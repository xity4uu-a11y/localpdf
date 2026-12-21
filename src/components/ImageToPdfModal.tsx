import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Download,
  FilePlus2,
  FolderOpen,
  ImagePlus,
  RotateCw,
  ScanText,
  Sparkles,
  Trash2,
  X
} from 'lucide-react';
import { ENHANCE_PRESETS } from '../lib/documentEnhancer';
import {
  buildPdfFromImages,
  normalizeBrowserImageFile,
  type ImagePageInput,
  type ImagePageSize
} from '../lib/imageToPdf';
import type { EnhancePreset, RotationDelta } from '../lib/types';

interface ImageToPdfModalProps {
  isOpen: boolean;
  hasOpenDocument: boolean;
  initialFiles?: File[];
  onClearInitialFiles: () => void;
  onClose: () => void;
  onOpenGeneratedPdf: (
    bytes: Uint8Array,
    fileName: string,
    options?: { autoOcr?: boolean }
  ) => Promise<void>;
  onAppendGeneratedPdf: (bytes: Uint8Array, fileName: string) => Promise<void>;
  onNotify: (message: string) => void;
}

function makeImgId(): string {
  return `imgp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function ImageToPdfModal({
  isOpen,
  hasOpenDocument,
  initialFiles,
  onClearInitialFiles,
  onClose,
  onOpenGeneratedPdf,
  onAppendGeneratedPdf,
  onNotify
}: ImageToPdfModalProps) {
  const [items, setItems] = useState<ImagePageInput[]>([]);
  const [pageSize, setPageSize] = useState<ImagePageSize>('a4');
  const [marginPt, setMarginPt] = useState<number>(18);
  const [enhancePreset, setEnhancePreset] = useState<EnhancePreset>('crisp-document');
  const [autoOcrOnOpen, setAutoOcrOnOpen] = useState<boolean>(true);
  const [outputName, setOutputName] = useState('images-to-pdf.pdf');
  const [isDragging, setIsDragging] = useState(false);
  const [isLoadingFiles, setIsLoadingFiles] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const ingestFiles = useCallback(async (files: FileList | File[]) => {
    const fileArray = Array.from(files).filter(
      (f) => f.type.startsWith('image/') || /\.(png|jpe?g|webp|bmp|gif)$/i.test(f.name)
    );
    if (fileArray.length === 0) {
      setErrorMsg('Please select JPG, PNG, WebP, BMP, or GIF image files.');
      return;
    }

    setErrorMsg(null);
    setIsLoadingFiles(true);
    try {
      const parsed: ImagePageInput[] = [];
      for (const file of fileArray) {
        const normalized = await normalizeBrowserImageFile(file);
        parsed.push({
          id: makeImgId(),
          name: file.name,
          bytes: normalized.bytes,
          mimeType: normalized.mimeType,
          previewDataUrl: normalized.previewDataUrl,
          widthPx: normalized.widthPx,
          heightPx: normalized.heightPx,
          rotation: 0
        });
      }

      setItems((prev) => {
        const next = [...prev, ...parsed];
        if (prev.length === 0 && parsed[0]) {
          const base = parsed[0].name.replace(/\.[^.]+$/, '');
          setOutputName(`${base || 'images'}.pdf`);
        }
        return next;
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to read one or more images.');
    } finally {
      setIsLoadingFiles(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen && initialFiles && initialFiles.length > 0) {
      void ingestFiles(initialFiles);
      onClearInitialFiles();
    }
  }, [isOpen, initialFiles, ingestFiles, onClearInitialFiles]);

  if (!isOpen) return null;

  function moveItem(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= items.length) return;
    setItems((prev) => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return next;
    });
  }

  function rotateItem(id: string) {
    setItems((prev) =>
      prev.map((item) =>
        item.id === id
          ? { ...item, rotation: (((item.rotation + 90) % 360) as RotationDelta) }
          : item
      )
    );
  }

  function removeItem(id: string) {
    setItems((prev) => prev.filter((item) => item.id !== id));
  }

  function normalizedFilename(): string {
    const cleaned = (outputName || 'images-to-pdf').trim().replace(/[\\/:*?"<>|]/g, '-');
    return cleaned.toLowerCase().endsWith('.pdf') ? cleaned : `${cleaned}.pdf`;
  }

  async function handleAction(action: 'download' | 'open' | 'append') {
    if (items.length === 0) return;
    setErrorMsg(null);
    setIsGenerating(true);
    try {
      const pdfBytes = await buildPdfFromImages(items, {
        pageSize,
        marginPt,
        fitMode: 'contain',
        enhancePreset
      });
      const fileName = normalizedFilename();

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
        onNotify(
          `Downloaded "${fileName}" (${items.length} page${items.length === 1 ? '' : 's'}, ${ENHANCE_PRESETS[enhancePreset].shortLabel}) — 0 bytes uploaded`
        );
        onClose();
        return;
      }

      if (action === 'append') {
        await onAppendGeneratedPdf(pdfBytes, fileName);
        setItems([]);
        onClose();
        return;
      }

      await onOpenGeneratedPdf(pdfBytes, fileName, { autoOcr: autoOcrOnOpen });
      setItems([]);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not build PDF from images.');
    } finally {
      setIsGenerating(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Convert Images to PDF"
    >
      <div className="modal-card modal-card-wide">
        <div className="modal-header">
          <div>
            <h2 className="modal-title">Images to PDF Converter</h2>
            <p className="modal-subtitle">
              Combine JPG, PNG, WebP, or scans into a clean PDF locally — then download or edit right away.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={onClose}
            aria-label="Close Images to PDF dialog"
          >
            <X size={15} />
          </button>
        </div>

        <div className="modal-body modal-body-scroll">
          <div
            className={`img-drop-strip ${isDragging ? 'dragging' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (e.dataTransfer.files?.length) {
                void ingestFiles(e.dataTransfer.files);
              }
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div className="img-drop-icon" aria-hidden="true">
                <ImagePlus size={18} />
              </div>
              <div style={{ textAlign: 'left' }}>
                <div style={{ fontWeight: 600, fontSize: 12.5 }}>
                  Drop images here or browse files
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                  Supports JPG, PNG, WebP, BMP, GIF · Multi-page · Reorder &amp; rotate before export
                </div>
              </div>
            </div>
            <button
              type="button"
              className="btn"
              onClick={() => fileInputRef.current?.click()}
              disabled={isLoadingFiles}
            >
              <FolderOpen size={13} />
              <span>{isLoadingFiles ? 'Loading...' : 'Add Images'}</span>
            </button>
          </div>

          {errorMsg && <div className="modal-error-banner">{errorMsg}</div>}

          {items.length > 0 && (
            <>
              <div className="img-settings-grid">
                <div className="field-group">
                  <label className="field-label" htmlFor="img2pdf-size">
                    Page Size
                  </label>
                  <select
                    id="img2pdf-size"
                    className="select"
                    value={pageSize}
                    onChange={(e) => setPageSize(e.target.value as ImagePageSize)}
                  >
                    <option value="a4">A4 Portrait (210 × 297 mm)</option>
                    <option value="a4-landscape">A4 Landscape (297 × 210 mm)</option>
                    <option value="letter">US Letter (8.5 × 11 in)</option>
                    <option value="fit">Fit Page to Image</option>
                  </select>
                </div>

                <div className="field-group">
                  <label className="field-label" htmlFor="img2pdf-margin">
                    Page Margin
                  </label>
                  <select
                    id="img2pdf-margin"
                    className="select"
                    value={marginPt}
                    onChange={(e) => setMarginPt(Number(e.target.value))}
                  >
                    <option value={0}>None (Full Bleed)</option>
                    <option value={18}>Small (18 pt)</option>
                    <option value={36}>Standard (36 pt)</option>
                  </select>
                </div>

                <div className="field-group">
                  <label className="field-label" htmlFor="img2pdf-filename">
                    Output Filename
                  </label>
                  <input
                    id="img2pdf-filename"
                    className="input"
                    value={outputName}
                    onChange={(e) => setOutputName(e.target.value)}
                    placeholder="document.pdf"
                  />
                </div>
              </div>

              <div className="img-enhance-bar">
                <div className="field-group" style={{ flex: 1, minWidth: 200 }}>
                  <label className="field-label" htmlFor="img2pdf-enhance">
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      <Sparkles size={12} />
                      <span>Graphics &amp; Ink Quality (Lossless HD)</span>
                    </span>
                  </label>
                  <select
                    id="img2pdf-enhance"
                    className="select"
                    value={enhancePreset}
                    onChange={(e) => setEnhancePreset(e.target.value as EnhancePreset)}
                  >
                    <option value="crisp-document">Crisp Document HD (Recommended — sharp text &amp; white paper)</option>
                    <option value="ultra-print">Ultra Sharp Print 2x (Strong de-blur &amp; deep black ink)</option>
                    <option value="vivid-color">Vivid Color HD (Richer colors &amp; contrast)</option>
                    <option value="original">Original (Keep raw image untouched)</option>
                  </select>
                </div>

                <label className="checkbox-row" style={{ alignSelf: 'flex-end', paddingBottom: 6 }}>
                  <input
                    type="checkbox"
                    checked={autoOcrOnOpen}
                    onChange={(e) => setAutoOcrOnOpen(e.target.checked)}
                  />
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12 }}>
                    <ScanText size={13} />
                    <span>Auto-detect editable text (Local OCR) in Editor</span>
                  </span>
                </label>
              </div>

              <div className="img-queue-header">
                <span>
                  {items.length} page{items.length === 1 ? '' : 's'} queued
                </span>
                <button
                  type="button"
                  className="btn btn-danger"
                  style={{ height: 24, fontSize: 11.5 }}
                  onClick={() => setItems([])}
                >
                  Clear All
                </button>
              </div>

              <div className="img-queue-grid">
                {items.map((item, idx) => (
                  <div key={item.id} className="img-queue-card">
                    <div className="img-queue-thumb">
                      <span className="img-queue-badge">P{idx + 1}</span>
                      <img
                        src={item.previewDataUrl}
                        alt={item.name}
                        style={{
                          transform: `rotate(${item.rotation}deg)`,
                          maxWidth: '100%',
                          maxHeight: '100%',
                          objectFit: 'contain'
                        }}
                      />
                    </div>
                    <div className="img-queue-name" title={item.name}>
                      {item.name}
                    </div>
                    <div className="img-queue-dims">
                      {item.widthPx}×{item.heightPx}px
                      {item.rotation !== 0 ? ` · ${item.rotation}°` : ''}
                    </div>
                    <div className="img-queue-actions">
                      <button
                        type="button"
                        className="mini-btn"
                        disabled={idx === 0}
                        onClick={() => moveItem(idx, -1)}
                        title="Move earlier"
                        aria-label={`Move ${item.name} earlier`}
                      >
                        <ArrowLeft size={12} />
                      </button>
                      <button
                        type="button"
                        className="mini-btn"
                        disabled={idx === items.length - 1}
                        onClick={() => moveItem(idx, 1)}
                        title="Move later"
                        aria-label={`Move ${item.name} later`}
                      >
                        <ArrowRight size={12} />
                      </button>
                      <button
                        type="button"
                        className="mini-btn"
                        onClick={() => rotateItem(item.id)}
                        title="Rotate 90° clockwise"
                        aria-label={`Rotate ${item.name}`}
                      >
                        <RotateCw size={12} />
                      </button>
                      <button
                        type="button"
                        className="mini-btn danger"
                        onClick={() => removeItem(item.id)}
                        title="Remove image"
                        aria-label={`Remove ${item.name}`}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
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
                disabled={items.length === 0 || isGenerating}
                onClick={() => handleAction('append')}
                title="Append these image pages to the end of your currently open PDF"
              >
                <FilePlus2 size={13} />
                <span>Append to Open PDF</span>
              </button>
            )}
            <button
              type="button"
              className="btn"
              disabled={items.length === 0 || isGenerating}
              onClick={() => handleAction('open')}
              title="Open the converted PDF right inside localpdf to add text, stamps, or signatures"
            >
              <span>Open in Editor</span>
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={items.length === 0 || isGenerating}
              onClick={() => handleAction('download')}
            >
              <Download size={13} />
              <span>{isGenerating ? 'Building PDF...' : 'Download PDF'}</span>
            </button>
          </div>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp,image/bmp,image/gif,.jpg,.jpeg,.png,.webp,.bmp,.gif"
          style={{ display: 'none' }}
          onChange={async (e) => {
            if (e.target.files?.length) {
              await ingestFiles(e.target.files);
            }
            e.target.value = '';
          }}
        />
      </div>
    </div>
  );
}
