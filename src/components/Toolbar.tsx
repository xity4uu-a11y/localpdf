import { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  Download,
  Eraser,
  FileImage,
  FilePlus,
  FilePlus2,
  FileText,
  FolderOpen,
  ImagePlus,
  Images,
  Moon,
  MousePointer2,
  PenTool,
  Plus,
  Receipt,
  Redo2,
  ScanText,
  Sparkles,
  Stamp,
  Sun,
  Type,
  TypeOutline,
  Undo2,
  ZoomIn,
  ZoomOut
} from 'lucide-react';
import type { DocumentSourceMode, ToolMode } from '../lib/types';

interface ToolbarProps {
  hasDocument: boolean;
  documentName: string;
  documentSourceMode: DocumentSourceMode;
  tool: ToolMode;
  onToolChange: (tool: ToolMode) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  zoom: number;
  onZoomChange: (zoom: number) => void;
  onOpenPdfClick: () => void;
  onOpenImageDirectClick: () => void;
  onOpenCleanPdf: () => void;
  onOpenInvoiceStudio: () => void;
  onOpenImageToPdf: () => void;
  onMergePdfClick: () => void;
  onOpenSample: () => void;
  onInsertImageClick: () => void;
  onOpenStamp: () => void;
  onOpenSignature: () => void;
  onRunOcr: () => void;
  isOcrRunning: boolean;
  ocrProgress: number;
  isPageEnhanced: boolean;
  onToggleQuickEnhance: () => void;
  onDownloadPdf: () => void;
  onDownloadImage: (format: 'png' | 'jpeg') => void;
  isExporting: boolean;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
}

export function Toolbar({
  hasDocument,
  documentName,
  documentSourceMode,
  tool,
  onToolChange,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  zoom,
  onZoomChange,
  onOpenPdfClick,
  onOpenImageDirectClick,
  onOpenCleanPdf,
  onOpenInvoiceStudio,
  onOpenImageToPdf,
  onMergePdfClick,
  onOpenSample,
  onInsertImageClick,
  onOpenStamp,
  onOpenSignature,
  onRunOcr,
  isOcrRunning,
  ocrProgress,
  isPageEnhanced,
  onToggleQuickEnhance,
  onDownloadPdf,
  onDownloadImage,
  isExporting,
  theme,
  onToggleTheme
}: ToolbarProps) {
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const createMenuRef = useRef<HTMLDivElement | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    function handleOutsideClick(e: MouseEvent) {
      const target = e.target as Node | null;
      if (createMenuRef.current && target && !createMenuRef.current.contains(target)) {
        setCreateMenuOpen(false);
      }
      if (exportMenuRef.current && target && !exportMenuRef.current.contains(target)) {
        setExportMenuOpen(false);
      }
    }
    window.addEventListener('mousedown', handleOutsideClick);
    return () => window.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  const isImageMode = documentSourceMode === 'image';

  return (
    <header className="toolbar" role="toolbar" aria-label="PDF and Image editor controls">
      {/* LEFT: Brand + Open (PDF/Image) + Compact Create Menu */}
      <div className="toolbar-group toolbar-left">
        <div className="brand-mark" title={documentName || 'localpdf'}>
          <span className="brand-icon" aria-hidden="true">
            LP
          </span>
          <span className="brand-word">localpdf</span>
        </div>

        <div className="toolbar-divider" />

        <button
          type="button"
          className="btn"
          onClick={onOpenPdfClick}
          title="Open local PDF or Image file"
        >
          <FolderOpen size={14} />
          <span>Open</span>
        </button>

        <button
          type="button"
          className={`btn ${isImageMode && hasDocument ? 'btn-active-soft' : ''}`}
          onClick={onOpenImageDirectClick}
          title="Open any JPG/PNG/WebP image directly to analyze font/color and edit text"
        >
          <FileImage size={14} />
          <span className="toolbar-hide-md">Edit Image</span>
        </button>

        <div className="toolbar-dropdown-wrap" ref={createMenuRef}>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setExportMenuOpen(false);
              setCreateMenuOpen((o) => !o);
            }}
            aria-expanded={createMenuOpen}
            title="Create Clean PDF, Invoice, Images to PDF, Merge, or Sample"
          >
            <Plus size={14} />
            <span className="toolbar-hide-sm">New</span>
            <ChevronDown size={12} />
          </button>

          {createMenuOpen && (
            <div className="toolbar-dropdown-menu align-left" role="menu">
              <button
                type="button"
                className="dropdown-item"
                role="menuitem"
                onClick={() => {
                  setCreateMenuOpen(false);
                  onOpenImageDirectClick();
                }}
              >
                <FileImage size={14} />
                <div>
                  <strong>Edit Image Text (Direct)</strong>
                  <span>Inspect font &amp; edit JPG/PNG without PDF</span>
                </div>
              </button>
              <button
                type="button"
                className="dropdown-item"
                role="menuitem"
                onClick={() => {
                  setCreateMenuOpen(false);
                  onOpenCleanPdf();
                }}
              >
                <FilePlus size={14} />
                <div>
                  <strong>Clean PDF Builder</strong>
                  <span>Custom size, logos, frames &amp; font styles</span>
                </div>
              </button>
              <button
                type="button"
                className="dropdown-item"
                role="menuitem"
                onClick={() => {
                  setCreateMenuOpen(false);
                  onOpenInvoiceStudio();
                }}
              >
                <Receipt size={14} />
                <div>
                  <strong>Invoice / Quotation Studio</strong>
                  <span>Vector GST/VAT invoice &amp; quote PDF</span>
                </div>
              </button>
              <button
                type="button"
                className="dropdown-item"
                role="menuitem"
                onClick={() => {
                  setCreateMenuOpen(false);
                  onOpenImageToPdf();
                }}
              >
                <Images size={14} />
                <div>
                  <strong>Images → PDF Converter</strong>
                  <span>Combine multiple photos into one PDF</span>
                </div>
              </button>
              {hasDocument && (
                <button
                  type="button"
                  className="dropdown-item"
                  role="menuitem"
                  onClick={() => {
                    setCreateMenuOpen(false);
                    onMergePdfClick();
                  }}
                >
                  <FilePlus2 size={14} />
                  <div>
                    <strong>Merge Another PDF</strong>
                    <span>Append pages from a local PDF file</span>
                  </div>
                </button>
              )}
              <div className="dropdown-sep" />
              <button
                type="button"
                className="dropdown-item"
                role="menuitem"
                onClick={() => {
                  setCreateMenuOpen(false);
                  onOpenSample();
                }}
              >
                <FileText size={14} />
                <div>
                  <strong>Load Sample PDF</strong>
                  <span>2-page invoice &amp; resume test document</span>
                </div>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* CENTER: Compact Editing Tools (Shrinks gracefully — NEVER hides Download!) */}
      {hasDocument && (
        <div className="toolbar-group toolbar-center">
          <div className="segmented" role="radiogroup" aria-label="Editing tools">
            <button
              type="button"
              className={`segmented-btn ${tool === 'select' ? 'active' : ''}`}
              onClick={() => onToolChange('select')}
              title="Select or move overlays (V)"
            >
              <MousePointer2 size={13} />
              <span className="tool-label">Select</span>
            </button>
            <button
              type="button"
              className={`segmented-btn ${tool === 'edit-text' ? 'active' : ''}`}
              onClick={() => onToolChange('edit-text')}
              title="Click or drag over any text to inspect font/color and edit in place (T)"
            >
              <TypeOutline size={13} />
              <span className="tool-label">Edit Text</span>
            </button>
            <button
              type="button"
              className={`segmented-btn ${tool === 'add-text' ? 'active' : ''}`}
              onClick={() => onToolChange('add-text')}
              title="Click anywhere to add new text (A)"
            >
              <Type size={13} />
              <span className="tool-label">Add</span>
            </button>
            <button
              type="button"
              className={`segmented-btn ${tool === 'image' ? 'active' : ''}`}
              onClick={onInsertImageClick}
              title="Insert or replace logo/image (I)"
            >
              <ImagePlus size={13} />
              <span className="tool-label">Image</span>
            </button>
            <button
              type="button"
              className={`segmented-btn ${tool === 'whiteout' ? 'active' : ''}`}
              onClick={() => onToolChange('whiteout')}
              title="Drag to draw whiteout or rectangle patch (W)"
            >
              <Eraser size={13} />
              <span className="tool-label">Patch</span>
            </button>
            <button
              type="button"
              className={`segmented-btn ${tool === 'stamp' ? 'active' : ''}`}
              onClick={onOpenStamp}
              title="Add, edit, or replace stamps (M)"
            >
              <Stamp size={13} />
              <span className="tool-label">Stamp</span>
            </button>
            <button
              type="button"
              className={`segmented-btn ${tool === 'signature' ? 'active' : ''}`}
              onClick={onOpenSignature}
              title="Draw, type, or upload a signature (S)"
            >
              <PenTool size={13} />
              <span className="tool-label">Sign</span>
            </button>
          </div>

          <button
            type="button"
            className={`btn ${isOcrRunning ? 'btn-active-soft' : ''}`}
            onClick={onRunOcr}
            disabled={isOcrRunning}
            title="Run Fast Local Font Brain + OCR across the entire page"
          >
            <ScanText size={13} />
            <span>{isOcrRunning ? `${Math.round(ocrProgress * 100)}%` : 'Inspect'}</span>
          </button>

          <button
            type="button"
            className={`btn ${isPageEnhanced ? 'btn-active-soft' : ''}`}
            onClick={onToggleQuickEnhance}
            title="Toggle Crisp Document HD enhancement"
          >
            <Sparkles size={13} />
            <span className="toolbar-hide-lg">{isPageEnhanced ? 'HD On' : 'HD'}</span>
          </button>

          <div className="toolbar-divider toolbar-hide-md" />

          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={onUndo}
            disabled={!canUndo}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
          >
            <Undo2 size={14} />
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={onRedo}
            disabled={!canRedo}
            title="Redo (Ctrl+Y)"
            aria-label="Redo"
          >
            <Redo2 size={14} />
          </button>

          <div className="toolbar-zoom-group">
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              onClick={() => onZoomChange(Math.max(0.5, Number((zoom - 0.15).toFixed(2))))}
              title="Zoom out"
              aria-label="Zoom out"
            >
              <ZoomOut size={14} />
            </button>
            <span className="zoom-readout">{Math.round(zoom * 100)}%</span>
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              onClick={() => onZoomChange(Math.min(2.5, Number((zoom + 0.15).toFixed(2))))}
              title="Zoom in"
              aria-label="Zoom in"
            >
              <ZoomIn size={14} />
            </button>
          </div>
        </div>
      )}

      {/* RIGHT: PERMANENTLY PINNED DOWNLOAD CTA + THEME (Zero Horizontal Scroll!) */}
      <div className="toolbar-group toolbar-right">
        {!hasDocument && (
          <div
            className="privacy-pill"
            title="All rendering, Font Brain analysis, and export run strictly inside your browser — 0 bytes uploaded."
          >
            <span className="privacy-dot" aria-hidden="true" />
            <span className="privacy-full">100% Local · 0 bytes uploaded</span>
            <span className="privacy-short">Local</span>
          </div>
        )}

        <button
          type="button"
          className="btn btn-ghost btn-icon"
          onClick={onToggleTheme}
          title={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
          aria-label="Toggle color theme"
        >
          {theme === 'light' ? <Moon size={14} /> : <Sun size={14} />}
        </button>

        {hasDocument && (
          <div className="download-split-group" ref={exportMenuRef}>
            <button
              type="button"
              className="btn btn-download-main"
              onClick={() => (isImageMode ? onDownloadImage('png') : onDownloadPdf())}
              disabled={isExporting}
              title={
                isImageMode
                  ? 'Download edited image as crisp HD PNG — zero watermark'
                  : 'Download edited PDF directly from browser memory — zero watermark'
              }
            >
              <Download size={14} />
              <span>
                {isExporting
                  ? 'Saving...'
                  : isImageMode
                    ? 'Download Image'
                    : 'Download PDF'}
              </span>
            </button>
            <button
              type="button"
              className="btn btn-download-caret"
              disabled={isExporting}
              aria-label="More download formats (PNG, JPG, PDF)"
              aria-expanded={exportMenuOpen}
              title="Choose export format: HD PNG, High-Quality JPG, or PDF"
              onClick={() => {
                setCreateMenuOpen(false);
                setExportMenuOpen((o) => !o);
              }}
            >
              <ChevronDown size={13} />
            </button>

            {exportMenuOpen && (
              <div className="toolbar-dropdown-menu align-right" role="menu">
                <button
                  type="button"
                  className="dropdown-item"
                  role="menuitem"
                  onClick={() => {
                    setExportMenuOpen(false);
                    onDownloadImage('png');
                  }}
                >
                  <FileImage size={14} />
                  <div>
                    <strong>Download HD Image (PNG)</strong>
                    <span>Lossless edited image with matched fonts</span>
                  </div>
                </button>
                <button
                  type="button"
                  className="dropdown-item"
                  role="menuitem"
                  onClick={() => {
                    setExportMenuOpen(false);
                    onDownloadImage('jpeg');
                  }}
                >
                  <Images size={14} />
                  <div>
                    <strong>Download Image (JPG)</strong>
                    <span>Compact 95% quality edited photo</span>
                  </div>
                </button>
                <div className="dropdown-sep" />
                <button
                  type="button"
                  className="dropdown-item"
                  role="menuitem"
                  onClick={() => {
                    setExportMenuOpen(false);
                    onDownloadPdf();
                  }}
                >
                  <FileText size={14} />
                  <div>
                    <strong>Download Document (PDF)</strong>
                    <span>Full multi-page edited PDF, zero watermark</span>
                  </div>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </header>
  );
}
