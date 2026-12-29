import { useEffect, useRef, useState } from 'react';
import { FileImage, FilePlus, FileText, FolderOpen, Images, Receipt, ScanText, Sparkles } from 'lucide-react';
import { ENHANCE_PRESETS, isEnhancementActive } from '../lib/documentEnhancer';
import { getCssFontStyle } from '../lib/fontMatcher';
import { getResolvedCssFontStyle, inspectTextStyleFromCanvas } from '../lib/fontStyleBrain';
import {
  computeReplacePatchRect,
  pdfRectToViewportRect,
  viewportPointToPdfPoint,
  viewportRectToPdfRect
} from '../lib/pdfEditor';
import {
  extractPageTextLines,
  renderBlankPageToCanvas,
  renderPageToCanvas,
  type LoadedPdfProxy
} from '../lib/pdfInspector';
import type {
  DocumentEdit,
  DocumentSourceMode,
  ExtractedTextLine,
  FontAliasRule,
  PageEnhanceSettings,
  PagePlanItem,
  PdfRect,
  StyleBrainAnalysis,
  ToolMode,
  ViewportRect
} from '../lib/types';

export interface DragEditRegionPayload {
  patchRect: PdfRect;
  vpRect: ViewportRect;
  inkHex: string;
  bgHex: string;
  bold: boolean;
  fontSizePt: number;
  styleAnalysis: StyleBrainAnalysis;
}

interface PdfWorkspaceProps {
  activePage: PagePlanItem | null;
  activePageNumber: number;
  totalPages: number;
  documentSourceMode: DocumentSourceMode;
  pdfProxy?: LoadedPdfProxy;
  zoom: number;
  tool: ToolMode;
  edits: DocumentEdit[];
  selectedEditId: string | null;
  fontAliases: FontAliasRule[];
  enhanceSettings?: PageEnhanceSettings;
  ocrLines?: ExtractedTextLine[];
  isOcrRunning: boolean;
  ocrStatus: string;
  ocrProgress: number;
  onNativeLinesChange: (pageId: string, count: number) => void;
  onCanvasReady: (canvas: HTMLCanvasElement | null, dpr: number) => void;
  onRunOcr: () => void;
  onQuickEnhance: () => void;
  onSelectEdit: (editId: string | null) => void;
  onUpdateEdit: (editId: string, updater: (edit: DocumentEdit) => DocumentEdit, recordHistory?: boolean) => void;
  onClickExtractedLine: (line: ExtractedTextLine) => string | null;
  onDragEditRegion: (payload: DragEditRegionPayload) => string | null;
  onCanvasAddText: (pdfX: number, pdfY: number) => void;
  onCanvasAddWhiteout: (pdfX: number, pdfY: number, pdfWidth: number, pdfHeight: number) => void;
  onOpenPdfClick: () => void;
  onOpenImageDirectClick: () => void;
  onOpenCleanPdf: () => void;
  onOpenInvoiceStudio: () => void;
  onOpenImageToPdf: () => void;
  onOpenSample: () => void;
  onDropPdfFile: (file: File) => void;
  onDropDirectImageFile: (file: File) => void;
  onDropImageFiles: (files: File[]) => void;
  onEditStamp: (editId: string) => void;
  onEditSignature: (editId: string) => void;
}

type DragState =
  | {
      mode: 'move';
      editId: string;
      startClientX: number;
      startClientY: number;
      origX: number;
      origY: number;
      origBaselineY?: number;
      origPatchX?: number;
      origPatchY?: number;
    }
  | {
      mode: 'resize';
      editId: string;
      corner: 'nw' | 'ne' | 'sw' | 'se';
      startClientX: number;
      startClientY: number;
      origX: number;
      origY: number;
      origW: number;
      origH: number;
      lockAspect: boolean;
      aspectRatio: number;
    }
  | {
      mode: 'draw-whiteout';
      startVpX: number;
      startVpY: number;
      curVpX: number;
      curVpY: number;
    }
  | {
      mode: 'draw-edit-text';
      startVpX: number;
      startVpY: number;
      curVpX: number;
      curVpY: number;
    };

export function PdfWorkspace({
  activePage,
  activePageNumber,
  totalPages,
  documentSourceMode,
  pdfProxy,
  zoom,
  tool,
  edits,
  selectedEditId,
  fontAliases,
  enhanceSettings,
  ocrLines,
  isOcrRunning,
  ocrStatus,
  ocrProgress,
  onNativeLinesChange,
  onCanvasReady,
  onRunOcr,
  onQuickEnhance,
  onSelectEdit,
  onUpdateEdit,
  onClickExtractedLine,
  onDragEditRegion,
  onCanvasAddText,
  onCanvasAddWhiteout,
  onOpenPdfClick,
  onOpenImageDirectClick,
  onOpenCleanPdf,
  onOpenInvoiceStudio,
  onOpenImageToPdf,
  onOpenSample,
  onDropPdfFile,
  onDropDirectImageFile,
  onDropImageFiles,
  onEditStamp,
  onEditSignature
}: PdfWorkspaceProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const renderDprRef = useRef<number>(1);
  const nativeLinesCbRef = useRef(onNativeLinesChange);
  const canvasReadyCbRef = useRef(onCanvasReady);
  nativeLinesCbRef.current = onNativeLinesChange;
  canvasReadyCbRef.current = onCanvasReady;

  const [pageDims, setPageDims] = useState({
    pageWidthPt: 612,
    pageHeightPt: 792,
    viewportWidthPx: 612,
    viewportHeightPx: 792
  });
  const [extractedLines, setExtractedLines] = useState<ExtractedTextLine[]>([]);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [editingInlineId, setEditingInlineId] = useState<string | null>(null);

  // Render active PDF/Image page and extract font-aware text lines (stable deps for 60fps speed)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!activePage || !canvas) {
      setExtractedLines([]);
      return;
    }

    let cancelled = false;

    async function renderAndInspect() {
      if (!activePage || !canvas) return;
      try {
        if (activePage.isBlank) {
          const res = await renderBlankPageToCanvas(
            canvas,
            activePage.blankWidthPt ?? 612,
            activePage.blankHeightPt ?? 792,
            zoom
          );
          if (!cancelled) {
            renderDprRef.current = res.dpr;
            canvasReadyCbRef.current(canvas, res.dpr);
            setPageDims({
              pageWidthPt: res.pageWidthPt,
              pageHeightPt: res.pageHeightPt,
              viewportWidthPx: res.viewportWidthPx,
              viewportHeightPx: res.viewportHeightPx
            });
            setExtractedLines([]);
            nativeLinesCbRef.current(activePage.id, 0);
          }
          return;
        }

        if (!pdfProxy) return;

        const res = await renderPageToCanvas(
          pdfProxy,
          activePage.sourcePageIndex + 1,
          canvas,
          zoom,
          activePage.rotationDelta,
          enhanceSettings
        );
        if (cancelled) return;

        renderDprRef.current = res.dpr;
        canvasReadyCbRef.current(canvas, res.dpr);

        setPageDims({
          pageWidthPt: res.pageWidthPt,
          pageHeightPt: res.pageHeightPt,
          viewportWidthPx: res.viewportWidthPx,
          viewportHeightPx: res.viewportHeightPx
        });

        const lines = await extractPageTextLines(
          pdfProxy,
          activePage.sourcePageIndex + 1,
          activePage.id,
          {
            canvas,
            scale: zoom,
            rotationDelta: activePage.rotationDelta,
            dpr: res.dpr,
            customAliases: fontAliases
          }
        );

        if (!cancelled) {
          setExtractedLines(lines);
          nativeLinesCbRef.current(activePage.id, lines.length);
        }
      } catch {
        // Ignore cancelled renders during rapid zoom/page switching
      }
    }

    renderAndInspect();
    return () => {
      cancelled = true;
    };
  }, [activePage, pdfProxy, zoom, fontAliases, enhanceSettings]);

  // Global pointer listeners for moving, resizing, and drawing whiteout boxes
  useEffect(() => {
    if (!dragState) return;

    function handleMove(e: PointerEvent) {
      if (!dragState) return;
      if (dragState.mode === 'move') {
        const dxPt = (e.clientX - dragState.startClientX) / zoom;
        const dyPt = -(e.clientY - dragState.startClientY) / zoom;

        onUpdateEdit(
          dragState.editId,
          (edit) => {
            if (edit.kind === 'replace-text') {
              return {
                ...edit,
                pdfX: Number((dragState.origX + dxPt).toFixed(2)),
                baselineY: Number(((dragState.origBaselineY ?? edit.baselineY) + dyPt).toFixed(2)),
                patchRect: {
                  ...edit.patchRect,
                  x: Number(((dragState.origPatchX ?? edit.patchRect.x) + dxPt).toFixed(2)),
                  y: Number(((dragState.origPatchY ?? edit.patchRect.y) + dyPt).toFixed(2))
                }
              };
            }
            return {
              ...edit,
              pdfX: Number((dragState.origX + dxPt).toFixed(2)),
              pdfY: Number((dragState.origY + dyPt).toFixed(2))
            };
          },
          false
        );
      } else if (dragState.mode === 'resize') {
        const dxPt = (e.clientX - dragState.startClientX) / zoom;
        const dyPt = -(e.clientY - dragState.startClientY) / zoom;

        let nextX = dragState.origX;
        let nextY = dragState.origY;
        let nextW = dragState.origW;
        let nextH = dragState.origH;

        if (dragState.corner.includes('e')) {
          nextW = Math.max(16, dragState.origW + dxPt);
        }
        if (dragState.corner.includes('w')) {
          const wCandidate = Math.max(16, dragState.origW - dxPt);
          nextX = dragState.origX + (dragState.origW - wCandidate);
          nextW = wCandidate;
        }
        if (dragState.corner.includes('n')) {
          nextH = Math.max(12, dragState.origH + dyPt);
        }
        if (dragState.corner.includes('s')) {
          const hCandidate = Math.max(12, dragState.origH - dyPt);
          nextY = dragState.origY + (dragState.origH - hCandidate);
          nextH = hCandidate;
        }

        if (dragState.lockAspect && dragState.aspectRatio > 0) {
          nextH = Math.max(12, nextW / dragState.aspectRatio);
          if (dragState.corner.includes('s')) {
            nextY = dragState.origY + (dragState.origH - nextH);
          }
        }

        onUpdateEdit(
          dragState.editId,
          (edit) => {
            if (
              edit.kind === 'image' ||
              edit.kind === 'shape' ||
              edit.kind === 'stamp' ||
              edit.kind === 'signature'
            ) {
              return {
                ...edit,
                pdfX: Number(nextX.toFixed(2)),
                pdfY: Number(nextY.toFixed(2)),
                pdfWidth: Number(nextW.toFixed(2)),
                pdfHeight: Number(nextH.toFixed(2))
              };
            }
            return edit;
          },
          false
        );
      } else if (dragState.mode === 'draw-whiteout' || dragState.mode === 'draw-edit-text') {
        const stage = stageRef.current;
        if (!stage) return;
        const rect = stage.getBoundingClientRect();
        const curVpX = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
        const curVpY = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
        setDragState((prev) =>
          prev && (prev.mode === 'draw-whiteout' || prev.mode === 'draw-edit-text')
            ? { ...prev, curVpX, curVpY }
            : prev
        );
      }
    }

    function handleUp() {
      if (dragState?.mode === 'draw-whiteout') {
        const x = Math.min(dragState.startVpX, dragState.curVpX);
        const y = Math.min(dragState.startVpY, dragState.curVpY);
        const w = Math.abs(dragState.curVpX - dragState.startVpX);
        const h = Math.abs(dragState.curVpY - dragState.startVpY);
        if (w >= 8 && h >= 6) {
          const pdfRect = viewportRectToPdfRect(
            { x, y, width: w, height: h },
            pageDims.pageHeightPt,
            zoom
          );
          onCanvasAddWhiteout(
            Number(pdfRect.x.toFixed(2)),
            Number(pdfRect.y.toFixed(2)),
            Number(pdfRect.width.toFixed(2)),
            Number(pdfRect.height.toFixed(2))
          );
        }
      } else if (dragState?.mode === 'draw-edit-text') {
        const x = Math.min(dragState.startVpX, dragState.curVpX);
        const y = Math.min(dragState.startVpY, dragState.curVpY);
        const w = Math.abs(dragState.curVpX - dragState.startVpX);
        const h = Math.abs(dragState.curVpY - dragState.startVpY);
        if (w >= 10 && h >= 7) {
          const pdfRect = viewportRectToPdfRect(
            { x, y, width: w, height: h },
            pageDims.pageHeightPt,
            zoom
          );
          const canvas = canvasRef.current;
          const ctx = canvas ? canvas.getContext('2d', { willReadFrequently: true }) : null;
          const dpr = renderDprRef.current || 1;
          const styleAnalysis = inspectTextStyleFromCanvas(ctx, { x, y, width: w, height: h }, dpr);
          const fontSizePt = Number(Math.max(6, Math.min(72, pdfRect.height * 0.82)).toFixed(1));
          const createdId = onDragEditRegion({
            patchRect: {
              x: Number(pdfRect.x.toFixed(2)),
              y: Number(pdfRect.y.toFixed(2)),
              width: Number(pdfRect.width.toFixed(2)),
              height: Number(pdfRect.height.toFixed(2))
            },
            vpRect: { x, y, width: w, height: h },
            inkHex: styleAnalysis.exactInkHex,
            bgHex: styleAnalysis.bgHex,
            bold: styleAnalysis.bold,
            fontSizePt,
            styleAnalysis
          });
          if (createdId) {
            setEditingInlineId(createdId);
          }
        }
      }
      setDragState(null);
    }

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
  }, [dragState, zoom, pageDims.pageHeightPt, onUpdateEdit, onCanvasAddWhiteout, onDragEditRegion]);

  // Empty welcome state
  if (!activePage) {
    return (
      <main
        className="workspace"
        onDragOver={(e) => {
          e.preventDefault();
          setIsDraggingFile(true);
        }}
        onDragLeave={() => setIsDraggingFile(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDraggingFile(false);
          const dropped = Array.from(e.dataTransfer.files ?? []);
          if (dropped.length === 0) return;
          const imageFiles = dropped.filter(
            (f) => f.type.startsWith('image/') || /\.(png|jpe?g|webp|bmp|gif)$/i.test(f.name)
          );
          if (imageFiles.length === 1 && !dropped[0].name.toLowerCase().endsWith('.pdf')) {
            onDropDirectImageFile(imageFiles[0]);
            return;
          }
          if (imageFiles.length > 1 && !dropped[0].name.toLowerCase().endsWith('.pdf')) {
            onDropImageFiles(imageFiles);
            return;
          }
          onDropPdfFile(dropped[0]);
        }}
      >
        <div className="empty-state">
          <div className={`dropzone-card ${isDraggingFile ? 'dragging' : ''}`}>
            <div className="dropzone-icon" aria-hidden="true">
              <FileText size={22} />
            </div>
            <h1 className="dropzone-title">Edit Images &amp; PDFs Locally — Matched Fonts, Exact Colors</h1>
            <p className="dropzone-subtitle">
              Drop any <strong>JPG / PNG image</strong> directly to inspect its exact old or modern
              font, ink color, and background texture and edit text in place — or open PDFs, build
              GST/VAT invoices, create custom Clean PDFs, and export with zero uploads.
            </p>
            <div className="dropzone-actions">
              <button type="button" className="btn btn-primary" onClick={onOpenImageDirectClick}>
                <FileImage size={14} />
                <span>Edit Image Text (JPG/PNG)</span>
              </button>
              <button type="button" className="btn btn-primary" onClick={onOpenPdfClick}>
                <FolderOpen size={14} />
                <span>Choose PDF File</span>
              </button>
              <button type="button" className="btn" onClick={onOpenInvoiceStudio}>
                <Receipt size={14} />
                <span>Invoice / Quote</span>
              </button>
              <button type="button" className="btn" onClick={onOpenCleanPdf}>
                <FilePlus size={14} />
                <span>Clean PDF</span>
              </button>
              <button type="button" className="btn" onClick={onOpenImageToPdf}>
                <Images size={14} />
                <span>Images → PDF</span>
              </button>
              <button type="button" className="btn" onClick={onOpenSample}>
                <span>Sample PDF</span>
              </button>
            </div>
            <p className="dropzone-footnote">
              100% client-side · Visual Font &amp; Color Brain + Fast Local OCR · 0 bytes uploaded
            </p>
          </div>
        </div>
      </main>
    );
  }

  const activeLines = ocrLines && ocrLines.length > 0 ? ocrLines : extractedLines;
  const activeLinesSource: 'pdf' | 'ocr' | 'none' =
    ocrLines && ocrLines.length > 0 ? 'ocr' : extractedLines.length > 0 ? 'pdf' : 'none';
  const enhancedActive = isEnhancementActive(enhanceSettings);

  const pageEdits = edits.filter((e) => e.pagePlanId === activePage.id);
  const replacedLineIds = new Set(
    pageEdits
      .filter((e): e is Extract<DocumentEdit, { kind: 'replace-text' }> => e.kind === 'replace-text')
      .map((e) => e.sourceLineId)
      .filter(Boolean)
  );

  function handleOverlayPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.target !== e.currentTarget) return;

    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    const vpX = e.clientX - rect.left;
    const vpY = e.clientY - rect.top;

    if (tool === 'add-text') {
      const { pdfX, pdfY } = viewportPointToPdfPoint(vpX, vpY, pageDims.pageHeightPt, zoom);
      onCanvasAddText(Number(pdfX.toFixed(2)), Number(pdfY.toFixed(2)));
      return;
    }

    if (tool === 'whiteout') {
      setDragState({
        mode: 'draw-whiteout',
        startVpX: vpX,
        startVpY: vpY,
        curVpX: vpX,
        curVpY: vpY
      });
      return;
    }

    if (tool === 'edit-text') {
      onSelectEdit(null);
      setEditingInlineId(null);
      setDragState({
        mode: 'draw-edit-text',
        startVpX: vpX,
        startVpY: vpY,
        curVpX: vpX,
        curVpY: vpY
      });
      return;
    }

    onSelectEdit(null);
    setEditingInlineId(null);
  }

  function startMove(e: React.PointerEvent, edit: DocumentEdit) {
    if (editingInlineId === edit.id) return;
    e.stopPropagation();
    onSelectEdit(edit.id);
    if (edit.kind === 'replace-text') {
      setDragState({
        mode: 'move',
        editId: edit.id,
        startClientX: e.clientX,
        startClientY: e.clientY,
        origX: edit.pdfX,
        origY: edit.patchRect.y,
        origBaselineY: edit.baselineY,
        origPatchX: edit.patchRect.x,
        origPatchY: edit.patchRect.y
      });
    } else {
      setDragState({
        mode: 'move',
        editId: edit.id,
        startClientX: e.clientX,
        startClientY: e.clientY,
        origX: edit.pdfX,
        origY: edit.pdfY
      });
    }
  }

  function startResize(
    e: React.PointerEvent,
    edit: Extract<DocumentEdit, { kind: 'image' | 'shape' | 'stamp' | 'signature' }>,
    corner: 'nw' | 'ne' | 'sw' | 'se'
  ) {
    e.stopPropagation();
    setDragState({
      mode: 'resize',
      editId: edit.id,
      corner,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: edit.pdfX,
      origY: edit.pdfY,
      origW: edit.pdfWidth,
      origH: edit.pdfHeight,
      lockAspect: edit.kind === 'image' ? edit.lockAspectRatio : false,
      aspectRatio: edit.kind === 'image' ? edit.aspectRatio : edit.pdfWidth / Math.max(1, edit.pdfHeight)
    });
  }

  const draftRectStyle =
    dragState?.mode === 'draw-whiteout' || dragState?.mode === 'draw-edit-text'
      ? {
          left: Math.min(dragState.startVpX, dragState.curVpX),
          top: Math.min(dragState.startVpY, dragState.curVpY),
          width: Math.abs(dragState.curVpX - dragState.startVpX),
          height: Math.abs(dragState.curVpY - dragState.startVpY)
        }
      : null;

  return (
    <main className="workspace">
      {!activePage.isBlank && ((activeLines.length === 0 && pageEdits.length === 0) || isOcrRunning) && (
        <div className="scanned-action-bar" role="region" aria-label="Image PDF text & graphics tools">
          {isOcrRunning ? (
            <div className="scanned-bar-progress">
              <ScanText size={14} />
              <span>
                {ocrStatus || 'Scanning text locally in browser...'} ({Math.round(ocrProgress * 100)}%)
              </span>
              <div className="ocr-progress-track inline">
                <div
                  className="ocr-progress-fill"
                  style={{ width: `${Math.max(8, Math.round(ocrProgress * 100))}%` }}
                />
              </div>
            </div>
          ) : (
            <>
              <span className="scanned-bar-text">
                <strong>Image / Scanned Page</strong> — 0 native text blocks. Scan locally to click-edit
                every field, or drag over any text in Edit Text mode.
              </span>
              <div className="scanned-bar-actions">
                <button type="button" className="btn btn-primary" onClick={onRunOcr}>
                  <ScanText size={13} />
                  <span>Scan Text (Local OCR)</span>
                </button>
                {!enhancedActive && (
                  <button type="button" className="btn" onClick={onQuickEnhance}>
                    <Sparkles size={13} />
                    <span>HD Enhance Graphics</span>
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      )}

      <div className="workspace-scroll">
        <div
          ref={stageRef}
          className="page-stage"
          style={{
            width: pageDims.viewportWidthPx,
            height: pageDims.viewportHeightPx,
            cursor:
              tool === 'add-text'
                ? 'text'
                : tool === 'whiteout' || tool === 'edit-text'
                  ? 'crosshair'
                  : 'default'
          }}
        >
          <canvas ref={canvasRef} className="pdf-canvas" />

          <div className="overlay-layer" onPointerDown={handleOverlayPointerDown}>
            {/* Detected Existing PDF or OCR Text Hitboxes */}
            {(tool === 'select' || tool === 'edit-text') &&
              activeLines.map((line) => {
                if (replacedLineIds.has(line.id)) return null;
                const vp = pdfRectToViewportRect(
                  {
                    x: line.pdfX,
                    y: line.pdfY,
                    width: line.pdfWidth,
                    height: line.pdfHeight
                  },
                  pageDims.pageHeightPt,
                  zoom
                );

                return (
                  <div
                    key={line.id}
                    className={`detected-text-box ${tool === 'edit-text' ? 'edit-mode-visible' : ''} ${line.source === 'ocr' ? 'ocr-box' : ''}`}
                    style={{
                      left: vp.x - 2,
                      top: vp.y - 1,
                      width: Math.max(12, vp.width + 4),
                      height: Math.max(12, vp.height + 2)
                    }}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      const createdId = onClickExtractedLine(line);
                      if (createdId) {
                        setEditingInlineId(createdId);
                      }
                    }}
                    title={`Click to edit (${line.source === 'ocr' ? 'OCR · ' : ''}${line.fontMatch.displayLabel}, ${line.fontSizePt}pt)`}
                  >
                    <span className="detected-font-tag">
                      {line.source === 'ocr' ? 'OCR · ' : ''}
                      {line.fontMatch.displayLabel} · {line.fontSizePt}pt
                    </span>
                  </div>
                );
              })}

            {/* Rendered User Edits */}
            {pageEdits.map((edit) => {
              const isSelected = edit.id === selectedEditId;

              if (edit.kind === 'replace-text') {
                const patch = computeReplacePatchRect(edit);
                const vpPatch = pdfRectToViewportRect(
                  patch,
                  pageDims.pageHeightPt,
                  zoom
                );
                const cssFont = getResolvedCssFontStyle({
                  fontFamily: edit.fontFamily,
                  visualFontFamily: edit.visualFontFamily,
                  customFontName: edit.customFontName,
                  bold: edit.bold,
                  italic: edit.italic,
                  fontWeight: edit.fontWeight
                });
                const isInline = editingInlineId === edit.id;
                const textTopOffset =
                  (pageDims.pageHeightPt - edit.baselineY - edit.fontSizePt * 0.88) * zoom -
                  vpPatch.y;
                const patchBg = !edit.coverOriginal
                  ? 'transparent'
                  : edit.bgPatchMode === 'gradient' || edit.bgPatchMode === 'smart-blend'
                    ? `linear-gradient(180deg, ${edit.bgTopHex || edit.backgroundHex} 0%, ${edit.backgroundHex} 50%, ${edit.bgBottomHex || edit.backgroundHex} 100%)`
                    : edit.backgroundHex;
                const textSoftFilter =
                  (edit.naturalSoftnessPx ?? 0) > 0.05
                    ? `blur(${((edit.naturalSoftnessPx ?? 0) * Math.min(1.5, zoom)).toFixed(2)}px)`
                    : undefined;

                return (
                  <div
                    key={edit.id}
                    className={`edit-overlay ${isSelected ? 'selected' : ''}`}
                    style={{
                      left: vpPatch.x,
                      top: vpPatch.y,
                      minWidth: vpPatch.width,
                      minHeight: vpPatch.height,
                      background: patchBg
                    }}
                    onPointerDown={(e) => startMove(e, edit)}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      onSelectEdit(edit.id);
                      setEditingInlineId(edit.id);
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectEdit(edit.id);
                    }}
                  >
                    {isInline ? (
                      <textarea
                        autoFocus
                        className="inline-text-editor"
                        value={edit.text}
                        rows={Math.max(1, edit.text.split('\n').length)}
                        style={{
                          marginLeft: (edit.pdfX - patch.x) * zoom,
                          marginTop: Math.max(0, textTopOffset),
                          fontFamily: cssFont.fontFamily,
                          fontWeight: cssFont.fontWeight,
                          fontStyle: cssFont.fontStyle,
                          textDecoration: edit.underline ? 'underline' : 'none',
                          textTransform: edit.uppercase ? 'uppercase' : 'none',
                          textAlign: edit.align ?? 'left',
                          letterSpacing: edit.letterSpacingPt ? edit.letterSpacingPt * zoom : undefined,
                          lineHeight: edit.lineHeight ?? 1.22,
                          fontSize: edit.fontSizePt * zoom,
                          color: edit.colorHex,
                          opacity: edit.inkOpacity ?? 1
                        }}
                        onChange={(e) =>
                          onUpdateEdit(edit.id, (prev) =>
                            prev.kind === 'replace-text' ? { ...prev, text: e.target.value } : prev
                          )
                        }
                        onFocus={(e) => e.currentTarget.select()}
                        onBlur={() => setEditingInlineId(null)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') setEditingInlineId(null);
                        }}
                      />
                    ) : (
                      <div
                        style={{
                          marginLeft: (edit.pdfX - patch.x) * zoom,
                          marginTop: Math.max(0, textTopOffset),
                          fontFamily: cssFont.fontFamily,
                          fontWeight: cssFont.fontWeight,
                          fontStyle: cssFont.fontStyle,
                          textDecoration: edit.underline ? 'underline' : 'none',
                          textTransform: edit.uppercase ? 'uppercase' : 'none',
                          textAlign: edit.align ?? 'left',
                          letterSpacing: edit.letterSpacingPt ? edit.letterSpacingPt * zoom : undefined,
                          fontSize: edit.fontSizePt * zoom,
                          color: edit.colorHex,
                          opacity: edit.inkOpacity ?? 1,
                          filter: textSoftFilter,
                          lineHeight: edit.lineHeight ?? 1.22,
                          whiteSpace: 'pre'
                        }}
                      >
                        {edit.text || ' '}
                      </div>
                    )}
                  </div>
                );
              }

              if (edit.kind === 'add-text') {
                const cssFont = getResolvedCssFontStyle({
                  fontFamily: edit.fontFamily,
                  visualFontFamily: edit.visualFontFamily,
                  customFontName: edit.customFontName,
                  bold: edit.bold,
                  italic: edit.italic,
                  fontWeight: edit.fontWeight
                });
                const vpX = edit.pdfX * zoom;
                const vpY = (pageDims.pageHeightPt - edit.pdfY - edit.fontSizePt * 0.9) * zoom;
                const isInline = editingInlineId === edit.id;
                const alignTransform =
                  edit.align === 'center'
                    ? 'translateX(-50%)'
                    : edit.align === 'right'
                      ? 'translateX(-100%)'
                      : undefined;

                return (
                  <div
                    key={edit.id}
                    className={`edit-overlay ${isSelected ? 'selected' : ''}`}
                    style={{
                      left: vpX,
                      top: vpY,
                      transform: alignTransform,
                      background: edit.backgroundHex || 'transparent',
                      padding: edit.backgroundHex ? `${3 * zoom}px ${5 * zoom}px` : 0,
                      opacity: edit.opacity
                    }}
                    onPointerDown={(e) => startMove(e, edit)}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      onSelectEdit(edit.id);
                      setEditingInlineId(edit.id);
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectEdit(edit.id);
                    }}
                  >
                    {isInline ? (
                      <textarea
                        autoFocus
                        className="inline-text-editor"
                        value={edit.text}
                        rows={Math.max(1, edit.text.split('\n').length)}
                        style={{
                          fontFamily: cssFont.fontFamily,
                          fontWeight: cssFont.fontWeight,
                          fontStyle: cssFont.fontStyle,
                          textDecoration: edit.underline ? 'underline' : 'none',
                          textTransform: edit.uppercase ? 'uppercase' : 'none',
                          textAlign: edit.align ?? 'left',
                          letterSpacing: edit.letterSpacingPt ? edit.letterSpacingPt * zoom : undefined,
                          lineHeight: edit.lineHeight ?? 1.25,
                          fontSize: edit.fontSizePt * zoom,
                          color: edit.colorHex
                        }}
                        onChange={(e) =>
                          onUpdateEdit(edit.id, (prev) =>
                            prev.kind === 'add-text' ? { ...prev, text: e.target.value } : prev
                          )
                        }
                        onBlur={() => setEditingInlineId(null)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') setEditingInlineId(null);
                        }}
                      />
                    ) : (
                      <div
                        style={{
                          fontFamily: cssFont.fontFamily,
                          fontWeight: cssFont.fontWeight,
                          fontStyle: cssFont.fontStyle,
                          textDecoration: edit.underline ? 'underline' : 'none',
                          textTransform: edit.uppercase ? 'uppercase' : 'none',
                          textAlign: edit.align ?? 'left',
                          letterSpacing: edit.letterSpacingPt ? edit.letterSpacingPt * zoom : undefined,
                          fontSize: edit.fontSizePt * zoom,
                          color: edit.colorHex,
                          lineHeight: edit.lineHeight ?? 1.25,
                          whiteSpace: 'pre'
                        }}
                      >
                        {edit.text || 'New text'}
                      </div>
                    )}
                  </div>
                );
              }

              if (edit.kind === 'shape') {
                const vp = pdfRectToViewportRect(
                  { x: edit.pdfX, y: edit.pdfY, width: edit.pdfWidth, height: edit.pdfHeight },
                  pageDims.pageHeightPt,
                  zoom
                );
                return (
                  <div
                    key={edit.id}
                    className={`edit-overlay ${isSelected ? 'selected' : ''}`}
                    style={{
                      left: vp.x,
                      top: vp.y,
                      width: vp.width,
                      height: vp.height,
                      background: edit.shapeType === 'line' ? 'transparent' : edit.fillHex,
                      border:
                        edit.shapeType === 'rect' && edit.strokeWidthPt > 0
                          ? `${edit.strokeWidthPt * zoom}px solid ${edit.strokeHex}`
                          : 'none',
                      opacity: edit.opacity,
                      display: 'flex',
                      alignItems: 'center'
                    }}
                    onPointerDown={(e) => startMove(e, edit)}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectEdit(edit.id);
                    }}
                  >
                    {edit.shapeType === 'line' && (
                      <div
                        style={{
                          width: '100%',
                          height: Math.max(1, edit.strokeWidthPt * zoom),
                          background: edit.strokeHex
                        }}
                      />
                    )}
                    {isSelected && (
                      <>
                        <span className="resize-handle nw" onPointerDown={(e) => startResize(e, edit, 'nw')} />
                        <span className="resize-handle ne" onPointerDown={(e) => startResize(e, edit, 'ne')} />
                        <span className="resize-handle sw" onPointerDown={(e) => startResize(e, edit, 'sw')} />
                        <span className="resize-handle se" onPointerDown={(e) => startResize(e, edit, 'se')} />
                      </>
                    )}
                  </div>
                );
              }

              if (edit.kind === 'image') {
                const vp = pdfRectToViewportRect(
                  { x: edit.pdfX, y: edit.pdfY, width: edit.pdfWidth, height: edit.pdfHeight },
                  pageDims.pageHeightPt,
                  zoom
                );
                return (
                  <div
                    key={edit.id}
                    className={`edit-overlay ${isSelected ? 'selected' : ''}`}
                    style={{
                      left: vp.x,
                      top: vp.y,
                      width: vp.width,
                      height: vp.height,
                      background: edit.coverUnderlying ? edit.coverColorHex : 'transparent'
                    }}
                    onPointerDown={(e) => startMove(e, edit)}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectEdit(edit.id);
                    }}
                  >
                    <img
                      src={edit.previewDataUrl}
                      alt={edit.name}
                      draggable={false}
                      style={{
                        width: '100%',
                        height: '100%',
                        objectFit: 'fill',
                        opacity: edit.opacity,
                        display: 'block',
                        pointerEvents: 'none'
                      }}
                    />
                    {isSelected && (
                      <>
                        <span className="resize-handle nw" onPointerDown={(e) => startResize(e, edit, 'nw')} />
                        <span className="resize-handle ne" onPointerDown={(e) => startResize(e, edit, 'ne')} />
                        <span className="resize-handle sw" onPointerDown={(e) => startResize(e, edit, 'sw')} />
                        <span className="resize-handle se" onPointerDown={(e) => startResize(e, edit, 'se')} />
                      </>
                    )}
                  </div>
                );
              }

              if (edit.kind === 'stamp') {
                const vp = pdfRectToViewportRect(
                  { x: edit.pdfX, y: edit.pdfY, width: edit.pdfWidth, height: edit.pdfHeight },
                  pageDims.pageHeightPt,
                  zoom
                );
                const hasSub = Boolean(edit.subtitle?.trim());
                const approxCharFactor = Math.max(4, (edit.text || 'STAMP').trim().length);
                const mainFontPx = Math.max(
                  8,
                  Math.min(
                    vp.height * (hasSub ? 0.34 : 0.45),
                    ((vp.width - 18 * zoom) / approxCharFactor) * 1.48
                  )
                );
                const subFontPx = Math.max(7, Math.min(13 * zoom, mainFontPx * 0.48));

                return (
                  <div
                    key={edit.id}
                    className={`edit-overlay ${isSelected ? 'selected' : ''}`}
                    style={{
                      left: vp.x,
                      top: vp.y,
                      width: vp.width,
                      height: vp.height,
                      background: edit.coverUnderlying ? edit.coverColorHex || '#ffffff' : 'transparent'
                    }}
                    title="Drag to move, drag corners to resize, or double-click to edit / replace stamp"
                    onPointerDown={(e) => startMove(e, edit)}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      onSelectEdit(edit.id);
                      onEditStamp(edit.id);
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectEdit(edit.id);
                    }}
                  >
                    <div
                      style={{
                        width: '100%',
                        height: '100%',
                        transform: `rotate(${edit.rotationDeg || 0}deg)`,
                        opacity: edit.opacity ?? 0.9,
                        pointerEvents: 'none',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center'
                      }}
                    >
                      {edit.mode === 'image' && edit.previewDataUrl ? (
                        <img
                          src={edit.previewDataUrl}
                          alt={edit.imageName || 'Stamp'}
                          draggable={false}
                          style={{
                            width: '100%',
                            height: '100%',
                            objectFit: 'contain',
                            display: 'block'
                          }}
                        />
                      ) : (
                        <div
                          className={`stamp-canvas-box stamp-style-${edit.style}`}
                          style={{
                            width: '100%',
                            height: '100%',
                            color: edit.style === 'filled' ? '#ffffff' : edit.colorHex,
                            borderColor: edit.colorHex,
                            borderWidth: Math.max(1.5, (edit.style === 'double' ? 2.2 : 2.6) * zoom),
                            background: edit.style === 'filled' ? edit.colorHex : 'transparent'
                          }}
                        >
                          {edit.style === 'double' && (
                            <div
                              className="stamp-double-inner"
                              style={{
                                inset: Math.max(2, 3.5 * zoom),
                                borderColor: edit.colorHex,
                                borderWidth: Math.max(1, 1 * zoom)
                              }}
                            />
                          )}
                          {edit.style === 'rounded' && (
                            <div
                              className="stamp-seal-rule top"
                              style={{ background: edit.colorHex, top: Math.max(3, 5 * zoom) }}
                            />
                          )}
                          <span
                            className="stamp-canvas-main"
                            style={{ fontSize: mainFontPx, lineHeight: 1.05 }}
                          >
                            {(edit.text || 'STAMP').toUpperCase()}
                          </span>
                          {hasSub && (
                            <span
                              className="stamp-canvas-sub"
                              style={{ fontSize: subFontPx, lineHeight: 1.1 }}
                            >
                              {edit.subtitle}
                            </span>
                          )}
                          {edit.style === 'rounded' && (
                            <div
                              className="stamp-seal-rule bottom"
                              style={{ background: edit.colorHex, bottom: Math.max(3, 5 * zoom) }}
                            />
                          )}
                        </div>
                      )}
                    </div>
                    {isSelected && (
                      <>
                        <span className="resize-handle nw" onPointerDown={(e) => startResize(e, edit, 'nw')} />
                        <span className="resize-handle ne" onPointerDown={(e) => startResize(e, edit, 'ne')} />
                        <span className="resize-handle sw" onPointerDown={(e) => startResize(e, edit, 'sw')} />
                        <span className="resize-handle se" onPointerDown={(e) => startResize(e, edit, 'se')} />
                      </>
                    )}
                  </div>
                );
              }

              // Signature edit
              const vp = pdfRectToViewportRect(
                { x: edit.pdfX, y: edit.pdfY, width: edit.pdfWidth, height: edit.pdfHeight },
                pageDims.pageHeightPt,
                zoom
              );
              const sigFont = getCssFontStyle(edit.fontFamily, false, true);

              return (
                <div
                  key={edit.id}
                  className={`edit-overlay ${isSelected ? 'selected' : ''}`}
                  style={{
                    left: vp.x,
                    top: vp.y,
                    width: vp.width,
                    height: vp.height,
                    display: 'flex',
                    alignItems: 'center',
                    background: edit.coverUnderlying ? edit.coverColorHex || '#ffffff' : 'transparent',
                    borderBottom: edit.showBaseline ? '1px solid #71717a' : 'none'
                  }}
                  title="Drag to move, resize corners, or double-click to edit / replace signature"
                  onPointerDown={(e) => startMove(e, edit)}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    onSelectEdit(edit.id);
                    onEditSignature(edit.id);
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectEdit(edit.id);
                  }}
                >
                  {(edit.mode === 'drawn' || edit.mode === 'image') && edit.previewDataUrl ? (
                    <img
                      src={edit.previewDataUrl}
                      alt={edit.imageName || 'Signature'}
                      draggable={false}
                      style={{
                        width: '100%',
                        height: '100%',
                        objectFit: 'contain',
                        opacity: edit.opacity ?? 1,
                        pointerEvents: 'none'
                      }}
                    />
                  ) : (
                    <span
                      style={{
                        fontFamily: sigFont.fontFamily,
                        fontStyle: 'italic',
                        fontSize: edit.fontSizePt * zoom,
                        color: edit.inkHex,
                        opacity: edit.opacity ?? 1,
                        paddingLeft: 4 * zoom,
                        whiteSpace: 'nowrap'
                      }}
                    >
                      {edit.typedText}
                    </span>
                  )}
                  {isSelected && (
                    <>
                      <span className="resize-handle nw" onPointerDown={(e) => startResize(e, edit, 'nw')} />
                      <span className="resize-handle ne" onPointerDown={(e) => startResize(e, edit, 'ne')} />
                      <span className="resize-handle sw" onPointerDown={(e) => startResize(e, edit, 'sw')} />
                      <span className="resize-handle se" onPointerDown={(e) => startResize(e, edit, 'se')} />
                    </>
                  )}
                </div>
              );
            })}

            {draftRectStyle && (
              <div
                className={
                  dragState?.mode === 'draw-edit-text'
                    ? 'draft-edit-text-rect'
                    : 'draft-whiteout-rect'
                }
                style={draftRectStyle}
              />
            )}
          </div>
        </div>
      </div>

      <footer className="workspace-statusbar">
        <span>
          {documentSourceMode === 'image' ? 'Direct Image Mode' : `Page ${activePageNumber} of ${totalPages}`} ·{' '}
          {activeLines.length} editable text block
          {activeLines.length === 1 ? '' : 's'}
          {activeLinesSource === 'ocr' ? ' (Font Brain + Local OCR)' : ' detected'}
          {enhancedActive && enhanceSettings
            ? ` · HD: ${ENHANCE_PRESETS[enhanceSettings.preset].shortLabel}`
            : ''}
        </span>
        <span className="statusbar-mono">
          {Math.round(pageDims.pageWidthPt)} x {Math.round(pageDims.pageHeightPt)} pt · Drag any
          text to instant-inspect font &amp; color
        </span>
      </footer>
    </main>
  );
}
