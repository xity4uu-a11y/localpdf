import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CleanPdfModal, type CleanPdfOpenPayload } from './components/CleanPdfModal';
import { ImageToPdfModal } from './components/ImageToPdfModal';
import { InspectorPanel } from './components/InspectorPanel';
import { InvoiceModal } from './components/InvoiceModal';
import { PageSidebar } from './components/PageSidebar';
import { PdfWorkspace, type DragEditRegionPayload } from './components/PdfWorkspace';
import { SignatureModal, type SignatureResult } from './components/SignatureModal';
import { StampModal, type StampResult } from './components/StampModal';
import { Toolbar } from './components/Toolbar';
import {
  createEnhanceSettings,
  ENHANCE_PRESETS,
  isEnhancementActive
} from './lib/documentEnhancer';
import {
  listUploadedCustomFonts,
  registerLocalCustomFont
} from './lib/fontStyleBrain';
import {
  exportEditedPageAsImageBytes,
  renderStyledTextPatchPng
} from './lib/imageExporter';
import { buildPdfFromImages, normalizeBrowserImageFile } from './lib/imageToPdf';
import {
  prewarmLocalOcrWorker,
  runFastRegionOcrAndInspect,
  runLocalOcrOnPdfPage
} from './lib/ocrEngine';
import { applyEditsAndExport, pdfRectToViewportRect } from './lib/pdfEditor';
import {
  loadPdfProxy,
  renderEnhancedPageToPngBytes,
  type LoadedPdfProxy
} from './lib/pdfInspector';
import { collectPluginFontAliases } from './lib/presets';
import { bytesToDataUrl, createMinimalSampleLogoPng, createSamplePdf } from './lib/samplePdf';
import type {
  DocumentEdit,
  DocumentSourceMode,
  EditorSnapshot,
  ExtractedTextLine,
  PageEnhanceSettings,
  PagePlanItem,
  PluginManifest,
  PluginPresetAction,
  RotationDelta,
  SignatureEdit,
  SourceDocument,
  StampEdit,
  StandardFontFamily,
  ToolMode
} from './lib/types';

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

const EMPTY_SNAPSHOT: EditorSnapshot = { pagePlan: [], edits: [] };

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [sources, setSources] = useState<SourceDocument[]>([]);
  const [pdfProxies, setPdfProxies] = useState<Map<string, LoadedPdfProxy>>(new Map());
  const [documentName, setDocumentName] = useState('');
  const [documentSourceMode, setDocumentSourceMode] = useState<DocumentSourceMode>('pdf');
  const [customFonts, setCustomFonts] = useState<string[]>(() => listUploadedCustomFonts());
  const [isRegionInspecting, setIsRegionInspecting] = useState(false);

  // Undo / redo history
  const [past, setPast] = useState<EditorSnapshot[]>([]);
  const [present, setPresent] = useState<EditorSnapshot>(EMPTY_SNAPSHOT);
  const [future, setFuture] = useState<EditorSnapshot[]>([]);

  const [activePageId, setActivePageId] = useState<string | null>(null);
  const [selectedEditId, setSelectedEditId] = useState<string | null>(null);
  const [tool, setTool] = useState<ToolMode>('edit-text');
  const [zoom, setZoom] = useState(1.15);
  const [isExporting, setIsExporting] = useState(false);
  const [signatureOpen, setSignatureOpen] = useState(false);
  const [editingSignatureId, setEditingSignatureId] = useState<string | null>(null);
  const [stampOpen, setStampOpen] = useState(false);
  const [editingStampId, setEditingStampId] = useState<string | null>(null);
  const [imageToPdfOpen, setImageToPdfOpen] = useState(false);
  const [cleanPdfOpen, setCleanPdfOpen] = useState(false);
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const [pendingConverterFiles, setPendingConverterFiles] = useState<File[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [pageEnhancements, setPageEnhancements] = useState<Record<string, PageEnhanceSettings>>({});
  const [ocrLinesByPage, setOcrLinesByPage] = useState<Record<string, ExtractedTextLine[]>>({});
  const [nativeLineCounts, setNativeLineCounts] = useState<Record<string, number>>({});
  const [ocrState, setOcrState] = useState<{
    running: boolean;
    pageId: string | null;
    status: string;
    progress: number;
  }>({ running: false, pageId: null, status: '', progress: 0 });
  const [pendingAutoOcrPageId, setPendingAutoOcrPageId] = useState<string | null>(null);

  const activeCanvasRef = useRef<{ canvas: HTMLCanvasElement | null; dpr: number }>({
    canvas: null,
    dpr: 1
  });

  const [textDefaults, setTextDefaults] = useState<{
    fontFamily: StandardFontFamily;
    bold: boolean;
    italic: boolean;
    fontSizePt: number;
    inkHex: string;
    backgroundHex: string;
    paddingPt: number;
  }>({
    fontFamily: 'helvetica',
    bold: false,
    italic: false,
    fontSizePt: 11,
    inkHex: '#1d1d1f',
    backgroundHex: '#ffffff',
    paddingPt: 1
  });

  const openFileInputRef = useRef<HTMLInputElement | null>(null);
  const directImageInputRef = useRef<HTMLInputElement | null>(null);
  const mergeFileInputRef = useRef<HTMLInputElement | null>(null);
  const imageFileInputRef = useRef<HTMLInputElement | null>(null);
  const replacingImageEditIdRef = useRef<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const fontAliases = useMemo(() => collectPluginFontAliases(), []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  const commitSnapshot = useCallback(
    (updater: (prev: EditorSnapshot) => EditorSnapshot) => {
      setPresent((prev) => {
        const next = updater(prev);
        setPast((h) => [...h.slice(-49), prev]);
        setFuture([]);
        return next;
      });
    },
    []
  );

  const handleUndo = useCallback(() => {
    setPast((prevPast) => {
      if (prevPast.length === 0) return prevPast;
      const previous = prevPast[prevPast.length - 1];
      setFuture((f) => [present, ...f]);
      setPresent(previous);
      if (previous.pagePlan.length > 0 && !previous.pagePlan.some((p) => p.id === activePageId)) {
        setActivePageId(previous.pagePlan[0].id);
      }
      return prevPast.slice(0, -1);
    });
  }, [present, activePageId]);

  const handleRedo = useCallback(() => {
    setFuture((prevFuture) => {
      if (prevFuture.length === 0) return prevFuture;
      const next = prevFuture[0];
      setPast((h) => [...h, present]);
      setPresent(next);
      return prevFuture.slice(1);
    });
  }, [present]);

  const loadNewPdfBytes = useCallback(
    async (
      bytes: Uint8Array,
      name: string,
      options?: { autoOcr?: boolean; sourceMode?: DocumentSourceMode }
    ) => {
      try {
        const proxy = await loadPdfProxy(bytes);
        const srcId = makeId('src');
        const newSrc: SourceDocument = {
          id: srcId,
          name,
          bytes: bytes.slice(),
          pageCount: proxy.numPages
        };
        const pages: PagePlanItem[] = Array.from({ length: proxy.numPages }, (_, i) => ({
          id: makeId('page'),
          sourceDocId: srcId,
          sourcePageIndex: i,
          rotationDelta: 0
        }));

        setSources([newSrc]);
        setPdfProxies(new Map([[srcId, proxy]]));
        setDocumentName(name);
        setDocumentSourceMode(options?.sourceMode ?? 'pdf');
        setPast([]);
        setFuture([]);
        setPresent({ pagePlan: pages, edits: [] });
        setPageEnhancements({});
        setOcrLinesByPage({});
        setNativeLineCounts({});
        setActivePageId(pages[0]?.id ?? null);
        setSelectedEditId(null);
        setTool('edit-text');
        if (options?.autoOcr && pages[0]) {
          prewarmLocalOcrWorker();
          setPendingAutoOcrPageId(pages[0].id);
        } else {
          setPendingAutoOcrPageId(null);
        }
        showToast(
          options?.sourceMode === 'image'
            ? `Opened image "${name}" — analyzing fonts, colors & editable text...`
            : `Loaded "${name}" (${proxy.numPages} page${proxy.numPages === 1 ? '' : 's'}) locally`
        );
      } catch (err) {
        showToast(
          `Could not open document: ${err instanceof Error ? err.message : 'invalid or encrypted file'}`
        );
      }
    },
    [showToast]
  );

  const handleOpenImageForEditing = useCallback(
    async (file: File) => {
      prewarmLocalOcrWorker();
      try {
        const normalized = await normalizeBrowserImageFile(file);
        const pdfBytes = await buildPdfFromImages(
          [
            {
              id: makeId('direct-img'),
              name: file.name,
              bytes: normalized.bytes,
              mimeType: normalized.mimeType,
              previewDataUrl: normalized.previewDataUrl,
              widthPx: normalized.widthPx,
              heightPx: normalized.heightPx,
              rotation: 0
            }
          ],
          { pageSize: 'fit', marginPt: 0, fitMode: 'contain' }
        );
        await loadNewPdfBytes(pdfBytes, file.name, { autoOcr: true, sourceMode: 'image' });
      } catch (err) {
        showToast(
          `Could not open image: ${err instanceof Error ? err.message : 'unsupported image format'}`
        );
      }
    },
    [loadNewPdfBytes, showToast]
  );

  const mergePdfBytes = useCallback(
    async (bytes: Uint8Array, name: string) => {
      try {
        const proxy = await loadPdfProxy(bytes);
        const srcId = makeId('src');
        const mergedSrc: SourceDocument = {
          id: srcId,
          name,
          bytes: bytes.slice(),
          pageCount: proxy.numPages
        };
        const appendedPages: PagePlanItem[] = Array.from({ length: proxy.numPages }, (_, i) => ({
          id: makeId('page'),
          sourceDocId: srcId,
          sourcePageIndex: i,
          rotationDelta: 0
        }));

        setSources((prev) => [...prev, mergedSrc]);
        setPdfProxies((prev) => {
          const next = new Map(prev);
          next.set(srcId, proxy);
          return next;
        });

        commitSnapshot((prev) => ({
          ...prev,
          pagePlan: [...prev.pagePlan, ...appendedPages]
        }));
        if (!activePageId && appendedPages[0]) {
          setActivePageId(appendedPages[0].id);
        }
        showToast(`Appended ${proxy.numPages} page${proxy.numPages === 1 ? '' : 's'} from "${name}"`);
      } catch (err) {
        showToast(`Merge failed: ${err instanceof Error ? err.message : 'invalid PDF'}`);
      }
    },
    [commitSnapshot, activePageId, showToast]
  );

  const handleOpenSample = useCallback(async () => {
    const bytes = await createSamplePdf();
    await loadNewPdfBytes(bytes, 'northwind-invoice-resume-sample.pdf');
  }, [loadNewPdfBytes]);

  const handleOpenCleanPdf = useCallback(
    async (payload: CleanPdfOpenPayload) => {
      try {
        const proxy = await loadPdfProxy(payload.basePdfBytes);
        const srcId = makeId('src');
        const newSrc: SourceDocument = {
          id: srcId,
          name: payload.fileName,
          bytes: payload.basePdfBytes.slice(),
          pageCount: proxy.numPages
        };
        const pages: PagePlanItem[] = Array.from({ length: proxy.numPages }, (_, i) => ({
          id: makeId('page'),
          sourceDocId: srcId,
          sourcePageIndex: i,
          rotationDelta: 0
        }));

        const initialEdits = pages[0] ? payload.createEditsForPage(pages[0].id) : [];

        setSources([newSrc]);
        setPdfProxies(new Map([[srcId, proxy]]));
        setDocumentName(payload.fileName);
        setDocumentSourceMode('pdf');
        setPast([]);
        setFuture([]);
        setPresent({ pagePlan: pages, edits: initialEdits });
        setPageEnhancements({});
        setOcrLinesByPage({});
        setNativeLineCounts({});
        setPendingAutoOcrPageId(null);
        setTextDefaults(payload.textDefaults);
        setActivePageId(pages[0]?.id ?? null);
        setSelectedEditId(initialEdits[0]?.id ?? null);
        setTool('select');
        showToast(
          `Created clean PDF "${payload.fileName}" (${proxy.numPages} page${proxy.numPages === 1 ? '' : 's'}) — drag logo or double-click text to edit`
        );
      } catch (err) {
        showToast(
          `Could not create clean PDF: ${err instanceof Error ? err.message : 'unexpected error'}`
        );
      }
    },
    [showToast]
  );

  const handleDropPdfFile = useCallback(
    async (file: File) => {
      const isImage =
        file.type.startsWith('image/') || /\.(png|jpe?g|webp|bmp|gif)$/i.test(file.name);
      if (isImage && !file.name.toLowerCase().endsWith('.pdf')) {
        await handleOpenImageForEditing(file);
        return;
      }
      if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
        showToast('Please select a PDF or Image (JPG/PNG/WebP) file.');
        return;
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      await loadNewPdfBytes(bytes, file.name, { sourceMode: 'pdf' });
    },
    [handleOpenImageForEditing, loadNewPdfBytes, showToast]
  );

  const handleDropImageFiles = useCallback((files: File[]) => {
    setPendingConverterFiles(files);
    setImageToPdfOpen(true);
  }, []);

  const handleUpdateEdit = useCallback(
    (editId: string, updater: (edit: DocumentEdit) => DocumentEdit, recordHistory = true) => {
      if (recordHistory) {
        commitSnapshot((prev) => ({
          ...prev,
          edits: prev.edits.map((e) => (e.id === editId ? updater(e) : e))
        }));
      } else {
        setPresent((prev) => ({
          ...prev,
          edits: prev.edits.map((e) => (e.id === editId ? updater(e) : e))
        }));
      }
    },
    [commitSnapshot]
  );

  const handleDeleteEdit = useCallback(
    (editId: string) => {
      commitSnapshot((prev) => ({
        ...prev,
        edits: prev.edits.filter((e) => e.id !== editId)
      }));
      setSelectedEditId((cur) => (cur === editId ? null : cur));
    },
    [commitSnapshot]
  );

  const handleClickExtractedLine = useCallback(
    (line: ExtractedTextLine): string | null => {
      if (!activePageId) return null;
      const existing = present.edits.find(
        (e) => e.kind === 'replace-text' && e.pagePlanId === activePageId && e.sourceLineId === line.id
      );
      if (existing) {
        setSelectedEditId(existing.id);
        return existing.id;
      }

      const sa = line.styleAnalysis;
      const newEdit: DocumentEdit = {
        id: makeId('rep'),
        kind: 'replace-text',
        pagePlanId: activePageId,
        sourceLineId: line.id,
        originalText: line.text,
        text: line.text,
        patchRect: {
          x: line.pdfX,
          y: line.pdfY,
          width: line.pdfWidth,
          height: line.pdfHeight
        },
        pdfX: line.pdfX,
        baselineY: line.baselineY,
        fontFamily: sa?.standardFallback ?? line.fontMatch.family,
        visualFontFamily: sa?.recommendedFont ?? line.fontMatch.family,
        fontWeight: sa?.fontWeight ?? (line.fontMatch.bold ? 700 : 400),
        bold: sa?.bold ?? line.fontMatch.bold,
        italic: sa?.italic ?? line.fontMatch.italic,
        fontSizePt: line.fontSizePt,
        colorHex: sa?.exactInkHex ?? line.inkHex,
        exactDetectedInkHex: sa?.exactInkHex ?? line.inkHex,
        backgroundHex: sa?.bgHex ?? line.bgHex,
        bgTopHex: sa?.bgTopHex,
        bgBottomHex: sa?.bgBottomHex,
        bgPatchMode: sa?.bgPatchMode ?? 'solid',
        inkOpacity: sa?.inkOpacity ?? 1,
        naturalSoftnessPx: sa?.naturalSoftnessPx ?? 0,
        grainAmount: sa?.grainAmount ?? 0,
        paddingPt: line.source === 'ocr' ? 1.5 : textDefaults.paddingPt,
        coverOriginal: true,
        detectedFontLabel: sa
          ? `Brain · ${sa.fontLabel} (${sa.confidencePct}%) · ${line.fontSizePt}pt`
          : `${line.source === 'ocr' ? 'OCR · ' : ''}${line.fontMatch.displayLabel} · ${line.fontSizePt}pt`,
        styleAnalysis: sa
      };

      commitSnapshot((prev) => ({
        ...prev,
        edits: [...prev.edits, newEdit]
      }));
      setSelectedEditId(newEdit.id);
      return newEdit.id;
    },
    [activePageId, present.edits, textDefaults.paddingPt, commitSnapshot]
  );

  const handleDragEditRegion = useCallback(
    (payload: DragEditRegionPayload): string | null => {
      if (!activePageId) return null;
      const sa = payload.styleAnalysis;
      const baselineY = Number((payload.patchRect.y + payload.fontSizePt * 0.22).toFixed(2));
      const newEditId = makeId('rep');
      const newEdit: DocumentEdit = {
        id: newEditId,
        kind: 'replace-text',
        pagePlanId: activePageId,
        originalText: '',
        text: '',
        patchRect: payload.patchRect,
        pdfX: payload.patchRect.x,
        baselineY,
        fontFamily: sa.standardFallback,
        visualFontFamily: sa.recommendedFont,
        fontWeight: sa.fontWeight,
        bold: sa.bold,
        italic: sa.italic,
        fontSizePt: payload.fontSizePt,
        colorHex: sa.exactInkHex,
        exactDetectedInkHex: sa.exactInkHex,
        backgroundHex: sa.bgHex,
        bgTopHex: sa.bgTopHex,
        bgBottomHex: sa.bgBottomHex,
        bgPatchMode: sa.bgPatchMode,
        inkOpacity: sa.inkOpacity,
        naturalSoftnessPx: sa.naturalSoftnessPx,
        grainAmount: sa.grainAmount,
        paddingPt: 1.5,
        coverOriginal: true,
        detectedFontLabel: `Brain · ${sa.fontLabel} (${sa.confidencePct}%) · ${payload.fontSizePt}pt`,
        styleAnalysis: sa
      };

      commitSnapshot((prev) => ({
        ...prev,
        edits: [...prev.edits, newEdit]
      }));
      setSelectedEditId(newEditId);

      // Run fast ~200ms cropped region OCR to auto-fill exact text without making user wait!
      const canvas = activeCanvasRef.current.canvas;
      const dpr = activeCanvasRef.current.dpr || 1;
      if (canvas) {
        setIsRegionInspecting(true);
        void runFastRegionOcrAndInspect(canvas, payload.vpRect, dpr)
          .then(({ text, styleAnalysis }) => {
            setPresent((prev) => ({
              ...prev,
              edits: prev.edits.map((e) =>
                e.id === newEditId && e.kind === 'replace-text'
                  ? {
                      ...e,
                      originalText: text || e.originalText,
                      text: e.text.trim() ? e.text : text,
                      fontFamily: styleAnalysis.standardFallback,
                      visualFontFamily: styleAnalysis.recommendedFont,
                      fontWeight: styleAnalysis.fontWeight,
                      bold: styleAnalysis.bold,
                      italic: styleAnalysis.italic,
                      colorHex: styleAnalysis.exactInkHex,
                      exactDetectedInkHex: styleAnalysis.exactInkHex,
                      backgroundHex: styleAnalysis.bgHex,
                      bgTopHex: styleAnalysis.bgTopHex,
                      bgBottomHex: styleAnalysis.bgBottomHex,
                      bgPatchMode: styleAnalysis.bgPatchMode,
                      inkOpacity: styleAnalysis.inkOpacity,
                      naturalSoftnessPx: styleAnalysis.naturalSoftnessPx,
                      grainAmount: styleAnalysis.grainAmount,
                      detectedFontLabel: `Brain · ${styleAnalysis.fontLabel} (${styleAnalysis.confidencePct}%) · ${e.fontSizePt}pt`,
                      styleAnalysis
                    }
                  : e
              )
            }));
          })
          .finally(() => setIsRegionInspecting(false));
      }

      return newEditId;
    },
    [activePageId, commitSnapshot]
  );

  const handleUploadCustomFont = useCallback(
    async (file: File, targetEditId?: string) => {
      try {
        const fontName = await registerLocalCustomFont(file);
        setCustomFonts(listUploadedCustomFonts());
        if (targetEditId) {
          handleUpdateEdit(
            targetEditId,
            (prev) =>
              prev.kind === 'replace-text' || prev.kind === 'add-text'
                ? { ...prev, customFontName: fontName }
                : prev,
            true
          );
        }
        showToast(`Loaded custom font "${fontName}" locally in browser`);
      } catch (err) {
        showToast(`Could not load font: ${err instanceof Error ? err.message : 'invalid font file'}`);
      }
    },
    [handleUpdateEdit, showToast]
  );

  const handleReinspectEdit = useCallback(
    async (editId: string) => {
      const edit = present.edits.find((e) => e.id === editId);
      const canvas = activeCanvasRef.current.canvas;
      const dpr = activeCanvasRef.current.dpr || 1;
      if (!edit || edit.kind !== 'replace-text' || !canvas) return;

      const pageHeightPt = canvas.height / Math.max(1, dpr) / Math.max(0.1, zoom);
      const vpRect = pdfRectToViewportRect(edit.patchRect, pageHeightPt, zoom);
      setIsRegionInspecting(true);
      try {
        const { text, styleAnalysis } = await runFastRegionOcrAndInspect(canvas, vpRect, dpr);
        handleUpdateEdit(
          editId,
          (prev) =>
            prev.kind === 'replace-text'
              ? {
                  ...prev,
                  originalText: text || prev.originalText,
                  text: prev.text.trim() ? prev.text : text,
                  fontFamily: styleAnalysis.standardFallback,
                  visualFontFamily: styleAnalysis.recommendedFont,
                  customFontName: undefined,
                  fontWeight: styleAnalysis.fontWeight,
                  bold: styleAnalysis.bold,
                  italic: styleAnalysis.italic,
                  colorHex: styleAnalysis.exactInkHex,
                  exactDetectedInkHex: styleAnalysis.exactInkHex,
                  backgroundHex: styleAnalysis.bgHex,
                  bgTopHex: styleAnalysis.bgTopHex,
                  bgBottomHex: styleAnalysis.bgBottomHex,
                  bgPatchMode: styleAnalysis.bgPatchMode,
                  inkOpacity: styleAnalysis.inkOpacity,
                  naturalSoftnessPx: styleAnalysis.naturalSoftnessPx,
                  grainAmount: styleAnalysis.grainAmount,
                  detectedFontLabel: `Brain · ${styleAnalysis.fontLabel} (${styleAnalysis.confidencePct}%) · ${prev.fontSizePt}pt`,
                  styleAnalysis
                }
              : prev,
          true
        );
        showToast(
          `Inspected: ${styleAnalysis.fontLabel} (${styleAnalysis.confidencePct}%) · Ink ${styleAnalysis.exactInkHex}`
        );
      } finally {
        setIsRegionInspecting(false);
      }
    },
    [present.edits, zoom, handleUpdateEdit, showToast]
  );

  const handleNativeLinesChange = useCallback((pageId: string, count: number) => {
    setNativeLineCounts((prev) => (prev[pageId] === count ? prev : { ...prev, [pageId]: count }));
  }, []);

  const handleCanvasReady = useCallback((canvas: HTMLCanvasElement | null, dpr: number) => {
    activeCanvasRef.current = { canvas, dpr };
  }, []);

  const handleRunOcrForPage = useCallback(
    async (targetPage: PagePlanItem | null) => {
      if (!targetPage || targetPage.isBlank) {
        showToast('Open a scanned or image PDF page first to run OCR.');
        return;
      }
      const proxy = pdfProxies.get(targetPage.sourceDocId);
      if (!proxy) return;

      setOcrState({
        running: true,
        pageId: targetPage.id,
        status: 'Preparing local OCR...',
        progress: 0.05
      });

      try {
        const lines = await runLocalOcrOnPdfPage(proxy, targetPage.sourcePageIndex + 1, targetPage.id, {
          rotationDelta: targetPage.rotationDelta,
          displayCanvas: activeCanvasRef.current.canvas,
          displayScale: zoom,
          displayDpr: activeCanvasRef.current.dpr,
          onProgress: (u) => {
            setOcrState((prev) => ({
              ...prev,
              status: u.status,
              progress: u.progress
            }));
          }
        });
        setOcrLinesByPage((prev) => ({ ...prev, [targetPage.id]: lines }));
        setTool('edit-text');
        showToast(
          lines.length > 0
            ? `Detected ${lines.length} editable text blocks locally — click any field to edit`
            : 'No readable text detected — drag over any area in Edit Text mode to edit manually'
        );
      } catch (err) {
        showToast(
          `Local OCR failed: ${err instanceof Error ? err.message : 'could not initialize browser OCR'}`
        );
      } finally {
        setOcrState({ running: false, pageId: null, status: '', progress: 0 });
      }
    },
    [pdfProxies, zoom, showToast]
  );

  const handleCanvasAddText = useCallback(
    (pdfX: number, pdfY: number) => {
      if (!activePageId) return;
      const edit: DocumentEdit = {
        id: makeId('txt'),
        kind: 'add-text',
        pagePlanId: activePageId,
        text: 'Edit text here',
        pdfX,
        pdfY,
        fontFamily: textDefaults.fontFamily,
        bold: textDefaults.bold,
        italic: textDefaults.italic,
        fontSizePt: textDefaults.fontSizePt,
        colorHex: textDefaults.inkHex,
        opacity: 1
      };
      commitSnapshot((prev) => ({
        ...prev,
        edits: [...prev.edits, edit]
      }));
      setSelectedEditId(edit.id);
      setTool('select');
    },
    [activePageId, textDefaults, commitSnapshot]
  );

  const handleCanvasAddWhiteout = useCallback(
    (pdfX: number, pdfY: number, pdfWidth: number, pdfHeight: number) => {
      if (!activePageId) return;
      const edit: DocumentEdit = {
        id: makeId('box'),
        kind: 'shape',
        pagePlanId: activePageId,
        shapeType: 'whiteout',
        pdfX,
        pdfY,
        pdfWidth,
        pdfHeight,
        fillHex: textDefaults.backgroundHex,
        strokeHex: '#1d1d1f',
        strokeWidthPt: 0,
        opacity: 1
      };
      commitSnapshot((prev) => ({
        ...prev,
        edits: [...prev.edits, edit]
      }));
      setSelectedEditId(edit.id);
      setTool('select');
    },
    [activePageId, textDefaults.backgroundHex, commitSnapshot]
  );

  const handleImageFileSelected = useCallback(
    async (file: File) => {
      if (!activePageId) return;
      let normalized;
      try {
        normalized = await normalizeBrowserImageFile(file);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Unsupported image format.');
        return;
      }

      const { bytes, mimeType, previewDataUrl, widthPx, heightPx } = normalized;
      const aspectRatio = widthPx / Math.max(1, heightPx);

      const replacingId = replacingImageEditIdRef.current;
      replacingImageEditIdRef.current = null;

      if (replacingId) {
        commitSnapshot((prev) => ({
          ...prev,
          edits: prev.edits.map((e) =>
            e.id === replacingId && e.kind === 'image'
              ? {
                  ...e,
                  name: file.name,
                  bytes,
                  mimeType,
                  previewDataUrl,
                  aspectRatio
                }
              : e
          )
        }));
        showToast(`Replaced image with "${file.name}"`);
        return;
      }

      const defaultW = Math.min(160, Math.max(48, widthPx * 0.5));
      const defaultH = defaultW / aspectRatio;
      const edit: DocumentEdit = {
        id: makeId('img'),
        kind: 'image',
        pagePlanId: activePageId,
        name: file.name,
        bytes,
        mimeType,
        previewDataUrl,
        pdfX: 48,
        pdfY: 700,
        pdfWidth: Number(defaultW.toFixed(1)),
        pdfHeight: Number(defaultH.toFixed(1)),
        aspectRatio,
        lockAspectRatio: true,
        coverUnderlying: true,
        coverColorHex: '#ffffff',
        opacity: 1
      };
      commitSnapshot((prev) => ({
        ...prev,
        edits: [...prev.edits, edit]
      }));
      setSelectedEditId(edit.id);
      setTool('select');
      showToast(`Placed "${file.name}" — drag corners to align over existing logo`);
    },
    [activePageId, commitSnapshot, showToast]
  );

  const handleSwapWithDemoLogo = useCallback(
    (editId: string) => {
      const bytes = createMinimalSampleLogoPng();
      const previewDataUrl = bytesToDataUrl(bytes, 'image/png');
      commitSnapshot((prev) => ({
        ...prev,
        edits: prev.edits.map((e) =>
          e.id === editId && e.kind === 'image'
            ? {
                ...e,
                name: 'studio-emblem-demo.png',
                bytes,
                mimeType: 'image/png',
                previewDataUrl,
                aspectRatio: 1
              }
            : e
        )
      }));
      showToast('Swapped with built-in demo studio emblem');
    },
    [commitSnapshot, showToast]
  );

  const handleApplyStamp = useCallback(
    (stamp: StampResult) => {
      if (!activePageId) return;
      if (editingStampId) {
        commitSnapshot((prev) => ({
          ...prev,
          edits: prev.edits.map((e) =>
            e.id === editingStampId && e.kind === 'stamp'
              ? {
                  ...e,
                  mode: stamp.mode,
                  text: stamp.text,
                  subtitle: stamp.subtitle,
                  style: stamp.style,
                  colorHex: stamp.colorHex,
                  rotationDeg: stamp.rotationDeg,
                  opacity: stamp.opacity,
                  coverUnderlying: stamp.coverUnderlying,
                  coverColorHex: stamp.coverColorHex,
                  imageName: stamp.imageName,
                  bytes: stamp.bytes,
                  mimeType: stamp.mimeType,
                  previewDataUrl: stamp.previewDataUrl
                }
              : e
          )
        }));
        setEditingStampId(null);
        showToast(`Updated stamp "${stamp.text}"`);
        return;
      }

      const defaultW = stamp.mode === 'image' ? 140 : 172;
      const defaultH =
        stamp.mode === 'image' && stamp.aspectRatio
          ? Math.max(42, Math.min(150, Number((defaultW / stamp.aspectRatio).toFixed(1))))
          : stamp.subtitle
            ? 62
            : 54;

      const edit: StampEdit = {
        id: makeId('stamp'),
        kind: 'stamp',
        pagePlanId: activePageId,
        mode: stamp.mode,
        text: stamp.text,
        subtitle: stamp.subtitle,
        style: stamp.style,
        colorHex: stamp.colorHex,
        rotationDeg: stamp.rotationDeg,
        opacity: stamp.opacity,
        coverUnderlying: stamp.coverUnderlying,
        coverColorHex: stamp.coverColorHex,
        imageName: stamp.imageName,
        bytes: stamp.bytes,
        mimeType: stamp.mimeType,
        previewDataUrl: stamp.previewDataUrl,
        pdfX: 372,
        pdfY: 596,
        pdfWidth: defaultW,
        pdfHeight: defaultH
      };
      commitSnapshot((prev) => ({
        ...prev,
        edits: [...prev.edits, edit]
      }));
      setSelectedEditId(edit.id);
      setTool('select');
      showToast('Stamp placed — drag, resize, double-click to edit, or press Delete to remove');
    },
    [activePageId, editingStampId, commitSnapshot, showToast]
  );

  const handleApplySignature = useCallback(
    (sig: SignatureResult) => {
      if (!activePageId) return;
      if (editingSignatureId) {
        commitSnapshot((prev) => ({
          ...prev,
          edits: prev.edits.map((e) =>
            e.id === editingSignatureId && e.kind === 'signature'
              ? {
                  ...e,
                  mode: sig.mode,
                  pngBytes: sig.pngBytes,
                  mimeType: sig.mimeType,
                  imageName: sig.imageName,
                  previewDataUrl: sig.previewDataUrl,
                  typedText: sig.typedText,
                  fontFamily: sig.fontFamily,
                  inkHex: sig.inkHex,
                  showBaseline: sig.showBaseline,
                  coverUnderlying: sig.coverUnderlying,
                  coverColorHex: sig.coverColorHex
                }
              : e
          )
        }));
        setEditingSignatureId(null);
        showToast('Signature updated');
        return;
      }

      const edit: SignatureEdit = {
        id: makeId('sig'),
        kind: 'signature',
        pagePlanId: activePageId,
        mode: sig.mode,
        pngBytes: sig.pngBytes,
        mimeType: sig.mimeType,
        imageName: sig.imageName,
        previewDataUrl: sig.previewDataUrl,
        typedText: sig.typedText,
        fontFamily: sig.fontFamily,
        fontSizePt: 22,
        inkHex: sig.inkHex,
        opacity: 1,
        coverUnderlying: sig.coverUnderlying,
        coverColorHex: sig.coverColorHex,
        pdfX: 54,
        pdfY: 120,
        pdfWidth: 180,
        pdfHeight: 54,
        showBaseline: sig.showBaseline
      };
      commitSnapshot((prev) => ({
        ...prev,
        edits: [...prev.edits, edit]
      }));
      setSelectedEditId(edit.id);
      setTool('select');
      showToast('Signature placed — drag, resize, double-click to edit, or press Delete to remove');
    },
    [activePageId, editingSignatureId, commitSnapshot, showToast]
  );

  const handleMovePage = useCallback(
    (index: number, direction: -1 | 1) => {
      const target = index + direction;
      if (target < 0 || target >= present.pagePlan.length) return;
      commitSnapshot((prev) => {
        const nextPlan = [...prev.pagePlan];
        const [moved] = nextPlan.splice(index, 1);
        nextPlan.splice(target, 0, moved);
        return { ...prev, pagePlan: nextPlan };
      });
    },
    [present.pagePlan.length, commitSnapshot]
  );

  const handleRotatePage = useCallback(
    (pageId: string) => {
      commitSnapshot((prev) => ({
        ...prev,
        pagePlan: prev.pagePlan.map((p) =>
          p.id === pageId
            ? { ...p, rotationDelta: (((p.rotationDelta + 90) % 360) as RotationDelta) }
            : p
        )
      }));
    },
    [commitSnapshot]
  );

  const handleDeletePage = useCallback(
    (pageId: string) => {
      if (present.pagePlan.length <= 1) return;
      commitSnapshot((prev) => {
        const remaining = prev.pagePlan.filter((p) => p.id !== pageId);
        return {
          pagePlan: remaining,
          edits: prev.edits.filter((e) => e.pagePlanId !== pageId)
        };
      });
      if (activePageId === pageId) {
        const nextPage = present.pagePlan.find((p) => p.id !== pageId);
        setActivePageId(nextPage?.id ?? null);
      }
      setSelectedEditId(null);
    },
    [present.pagePlan, activePageId, commitSnapshot]
  );

  const handleInsertBlankPage = useCallback(() => {
    const newPage: PagePlanItem = {
      id: makeId('blank'),
      sourceDocId: 'blank',
      sourcePageIndex: 0,
      rotationDelta: 0,
      isBlank: true,
      blankWidthPt: 612,
      blankHeightPt: 792
    };
    commitSnapshot((prev) => ({
      ...prev,
      pagePlan: [...prev.pagePlan, newPage]
    }));
    setActivePageId(newPage.id);
    showToast('Inserted blank Letter page (612 x 792 pt)');
  }, [commitSnapshot, showToast]);

  const handleApplyPluginDefaults = useCallback(
    (plugin: PluginManifest) => {
      setTextDefaults({
        fontFamily: plugin.defaults.fontFamily,
        bold: plugin.defaults.bold,
        italic: plugin.defaults.italic,
        fontSizePt: plugin.defaults.fontSizePt,
        inkHex: plugin.defaults.inkHex,
        backgroundHex: plugin.defaults.backgroundHex,
        paddingPt: plugin.defaults.paddingPt ?? 2
      });
      showToast(`Applied typography defaults from "${plugin.name}"`);
    },
    [showToast]
  );

  const handleTriggerPresetAction = useCallback(
    (plugin: PluginManifest, action: PluginPresetAction) => {
      if (action.kind === 'merge-plan') {
        mergeFileInputRef.current?.click();
        return;
      }
      if (!activePageId) return;

      if (action.kind === 'add-text') {
        const edit: DocumentEdit = {
          id: makeId('preset-txt'),
          kind: 'add-text',
          pagePlanId: activePageId,
          text: action.text ?? action.label,
          pdfX: action.offsetXPt ?? 54,
          pdfY: action.offsetYPt ?? 680,
          fontFamily: action.fontFamily ?? plugin.defaults.fontFamily,
          bold: action.bold ?? plugin.defaults.bold,
          italic: action.italic ?? plugin.defaults.italic,
          fontSizePt: action.fontSizePt ?? plugin.defaults.fontSizePt,
          colorHex: action.inkHex ?? plugin.defaults.inkHex,
          backgroundHex: action.backgroundHex,
          opacity: 1
        };
        commitSnapshot((prev) => ({ ...prev, edits: [...prev.edits, edit] }));
        setSelectedEditId(edit.id);
        showToast(`Added "${action.label}"`);
        return;
      }

      if (action.kind === 'whiteout') {
        const edit: DocumentEdit = {
          id: makeId('preset-box'),
          kind: 'shape',
          pagePlanId: activePageId,
          shapeType: 'whiteout',
          pdfX: action.offsetXPt ?? 54,
          pdfY: action.offsetYPt ?? 680,
          pdfWidth: action.widthPt ?? 160,
          pdfHeight: action.heightPt ?? 32,
          fillHex: action.backgroundHex ?? plugin.defaults.backgroundHex,
          strokeHex: '#1d1d1f',
          strokeWidthPt: 0,
          opacity: 1
        };
        commitSnapshot((prev) => ({ ...prev, edits: [...prev.edits, edit] }));
        setSelectedEditId(edit.id);
        showToast(`Placed "${action.label}"`);
        return;
      }

      if (action.kind === 'logo-slot') {
        const demoPng = createMinimalSampleLogoPng();
        const edit: DocumentEdit = {
          id: makeId('preset-logo'),
          kind: 'image',
          pagePlanId: activePageId,
          name: 'studio-emblem-demo.png',
          bytes: demoPng,
          mimeType: 'image/png',
          previewDataUrl: bytesToDataUrl(demoPng, 'image/png'),
          pdfX: action.offsetXPt ?? 48,
          pdfY: action.offsetYPt ?? 712,
          pdfWidth: 42,
          pdfHeight: 42,
          aspectRatio: 1,
          lockAspectRatio: true,
          coverUnderlying: true,
          coverColorHex: action.backgroundHex ?? '#ffffff',
          opacity: 1
        };
        commitSnapshot((prev) => ({ ...prev, edits: [...prev.edits, edit] }));
        setSelectedEditId(edit.id);
        showToast('Placed cover-enabled logo slot — click "Swap File" in Inspector to drop your logo');
        return;
      }

      if (action.kind === 'signature-slot') {
        const edit: DocumentEdit = {
          id: makeId('preset-sig'),
          kind: 'signature',
          pagePlanId: activePageId,
          mode: 'typed',
          typedText: action.text ?? 'Jordan Ellis',
          fontFamily: action.fontFamily ?? 'times',
          fontSizePt: action.fontSizePt ?? 18,
          inkHex: action.inkHex ?? '#1a365d',
          pdfX: action.offsetXPt ?? 54,
          pdfY: action.offsetYPt ?? 118,
          pdfWidth: action.widthPt ?? 170,
          pdfHeight: action.heightPt ?? 48,
          showBaseline: true
        };
        commitSnapshot((prev) => ({ ...prev, edits: [...prev.edits, edit] }));
        setSelectedEditId(edit.id);
        showToast(`Placed "${action.label}"`);
      }
    },
    [activePageId, commitSnapshot, showToast]
  );

  const handleDownloadPdf = useCallback(async () => {
    if (present.pagePlan.length === 0) return;
    setIsExporting(true);
    try {
      const outputBytes = await applyEditsAndExport(sources, present.pagePlan, present.edits, {
        pageEnhancements,
        renderEnhancedPagePng: async (planItem, settings) => {
          const proxy = pdfProxies.get(planItem.sourceDocId);
          if (!proxy) return null;
          return renderEnhancedPageToPngBytes(
            proxy,
            planItem.sourcePageIndex + 1,
            planItem.rotationDelta,
            settings
          );
        },
        renderStyledTextPatchPng
      });
      const copyBuffer = new Uint8Array(outputBytes.byteLength);
      copyBuffer.set(outputBytes);
      const blob = new Blob([copyBuffer.buffer], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const baseName = (documentName || 'document').replace(/\.(pdf|png|jpe?g|webp|bmp)$/i, '');
      const a = document.createElement('a');
      a.href = url;
      a.download = `${baseName}-edited.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showToast(`Downloaded "${baseName}-edited.pdf" — 0 bytes uploaded`);
    } catch (err) {
      showToast(`Export error: ${err instanceof Error ? err.message : 'failed to save PDF'}`);
    } finally {
      setIsExporting(false);
    }
  }, [sources, pdfProxies, pageEnhancements, present.pagePlan, present.edits, documentName, showToast]);

  const handleDownloadImage = useCallback(
    async (format: 'png' | 'jpeg') => {
      const current = present.pagePlan.find((p) => p.id === activePageId) ?? present.pagePlan[0];
      if (!current) return;
      setIsExporting(true);
      try {
        const proxy = pdfProxies.get(current.sourceDocId) ?? null;
        const pageEdits = present.edits.filter((e) => e.pagePlanId === current.id);
        const bytes = await exportEditedPageAsImageBytes(proxy, current, pageEdits, {
          format,
          quality: 0.95,
          enhanceSettings: pageEnhancements[current.id]
        });
        const copyBuffer = new Uint8Array(bytes.byteLength);
        copyBuffer.set(bytes);
        const mime = format === 'jpeg' ? 'image/jpeg' : 'image/png';
        const ext = format === 'jpeg' ? 'jpg' : 'png';
        const blob = new Blob([copyBuffer.buffer], { type: mime });
        const url = URL.createObjectURL(blob);
        const baseName = (documentName || 'image').replace(/\.(pdf|png|jpe?g|webp|bmp)$/i, '');
        const a = document.createElement('a');
        a.href = url;
        a.download = `${baseName}-edited.${ext}`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        showToast(`Downloaded HD "${baseName}-edited.${ext}" — 0 bytes uploaded`);
      } catch (err) {
        showToast(`Image export failed: ${err instanceof Error ? err.message : 'unexpected error'}`);
      } finally {
        setIsExporting(false);
      }
    },
    [present.pagePlan, present.edits, activePageId, pdfProxies, pageEnhancements, documentName, showToast]
  );

  // Global keyboard shortcuts
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        if (!isTyping) {
          e.preventDefault();
          if (e.shiftKey) handleRedo();
          else handleUndo();
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        if (!isTyping) {
          e.preventDefault();
          handleRedo();
        }
        return;
      }

      if (isTyping) return;

      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedEditId) {
          e.preventDefault();
          handleDeleteEdit(selectedEditId);
        }
      } else if (e.key.toLowerCase() === 'v') {
        setTool('select');
      } else if (e.key.toLowerCase() === 't') {
        setTool('edit-text');
      } else if (e.key.toLowerCase() === 'a') {
        setTool('add-text');
      } else if (e.key.toLowerCase() === 'w') {
        setTool('whiteout');
      } else if (e.key.toLowerCase() === 'm' && present.pagePlan.length > 0 && !stampOpen && !signatureOpen && !imageToPdfOpen && !cleanPdfOpen && !invoiceOpen) {
        setEditingStampId(null);
        setStampOpen(true);
      } else if (e.key.toLowerCase() === 's' && present.pagePlan.length > 0 && !stampOpen && !signatureOpen && !imageToPdfOpen && !cleanPdfOpen && !invoiceOpen) {
        setEditingSignatureId(null);
        setSignatureOpen(true);
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleUndo,
    handleRedo,
    selectedEditId,
    handleDeleteEdit,
    present.pagePlan.length,
    stampOpen,
    signatureOpen,
    imageToPdfOpen,
    cleanPdfOpen,
    invoiceOpen
  ]);

  const hasDocument = present.pagePlan.length > 0;
  const activePageIndex = present.pagePlan.findIndex((p) => p.id === activePageId);
  const activePage = activePageIndex >= 0 ? present.pagePlan[activePageIndex] : null;
  const activeProxy = activePage ? pdfProxies.get(activePage.sourceDocId) : undefined;
  const activePageEnhance = useMemo<PageEnhanceSettings>(
    () => (activePage && pageEnhancements[activePage.id]) || createEnhanceSettings('original'),
    [activePage, pageEnhancements]
  );
  const activeOcrLines = activePage ? ocrLinesByPage[activePage.id] : undefined;
  const activeNativeCount = activePage ? nativeLineCounts[activePage.id] ?? 0 : 0;
  const activeDetectedCount =
    activeOcrLines && activeOcrLines.length > 0 ? activeOcrLines.length : activeNativeCount;
  const activeDetectedSource: 'pdf' | 'ocr' | 'none' =
    activeOcrLines && activeOcrLines.length > 0
      ? 'ocr'
      : activeNativeCount > 0
        ? 'pdf'
        : 'none';

  // Auto-trigger local OCR after opening an image-converted PDF with Auto-OCR enabled
  useEffect(() => {
    if (!pendingAutoOcrPageId || !activePage || activePage.id !== pendingAutoOcrPageId) return;
    if (!activeProxy || ocrState.running) return;
    const target = activePage;
    const timer = window.setTimeout(() => {
      setPendingAutoOcrPageId((cur) => (cur === target.id ? null : cur));
      void handleRunOcrForPage(target);
    }, 320);
    return () => window.clearTimeout(timer);
  }, [pendingAutoOcrPageId, activePage, activeProxy, ocrState.running, handleRunOcrForPage]);

  const handleUpdatePageEnhance = useCallback(
    (next: PageEnhanceSettings) => {
      if (!activePageId) return;
      setPageEnhancements((prev) => ({ ...prev, [activePageId]: next }));
    },
    [activePageId]
  );

  const handleToggleQuickEnhance = useCallback(() => {
    if (!activePageId) return;
    const currentlyActive = isEnhancementActive(pageEnhancements[activePageId]);
    const next = currentlyActive
      ? createEnhanceSettings('original')
      : createEnhanceSettings('crisp-document');
    setPageEnhancements((prev) => ({ ...prev, [activePageId]: next }));
    showToast(
      currentlyActive
        ? 'Reset page graphics to Original'
        : `HD Enhance ON (${ENHANCE_PRESETS['crisp-document'].label}) — sharp text, clean white paper & rich colors`
    );
  }, [activePageId, pageEnhancements, showToast]);

  const handleApplyEnhanceToAllPages = useCallback(() => {
    if (!activePageId) return;
    const current = pageEnhancements[activePageId] ?? createEnhanceSettings('original');
    const nextMap: Record<string, PageEnhanceSettings> = {};
    for (const p of present.pagePlan) {
      nextMap[p.id] = { ...current };
    }
    setPageEnhancements(nextMap);
    showToast(`Applied "${ENHANCE_PRESETS[current.preset].shortLabel}" graphics to all ${present.pagePlan.length} pages`);
  }, [activePageId, pageEnhancements, present.pagePlan, showToast]);
  const activePageEdits = useMemo(
    () => (activePage ? present.edits.filter((e) => e.pagePlanId === activePage.id) : []),
    [activePage, present.edits]
  );
  const selectedEdit = useMemo(
    () => present.edits.find((e) => e.id === selectedEditId) ?? null,
    [present.edits, selectedEditId]
  );
  const editingStamp = useMemo(() => {
    if (!editingStampId) return null;
    const found = present.edits.find((e) => e.id === editingStampId);
    return found && found.kind === 'stamp' ? found : null;
  }, [present.edits, editingStampId]);
  const editingSignature = useMemo(() => {
    if (!editingSignatureId) return null;
    const found = present.edits.find((e) => e.id === editingSignatureId);
    return found && found.kind === 'signature' ? found : null;
  }, [present.edits, editingSignatureId]);

  return (
    <div className="app-shell">
      <Toolbar
        hasDocument={hasDocument}
        documentName={documentName}
        documentSourceMode={documentSourceMode}
        tool={tool}
        onToolChange={setTool}
        canUndo={past.length > 0}
        canRedo={future.length > 0}
        onUndo={handleUndo}
        onRedo={handleRedo}
        zoom={zoom}
        onZoomChange={setZoom}
        onOpenPdfClick={() => openFileInputRef.current?.click()}
        onOpenImageDirectClick={() => directImageInputRef.current?.click()}
        onOpenCleanPdf={() => setCleanPdfOpen(true)}
        onOpenInvoiceStudio={() => setInvoiceOpen(true)}
        onOpenImageToPdf={() => setImageToPdfOpen(true)}
        onMergePdfClick={() => mergeFileInputRef.current?.click()}
        onOpenSample={handleOpenSample}
        onInsertImageClick={() => {
          replacingImageEditIdRef.current = null;
          imageFileInputRef.current?.click();
        }}
        onOpenStamp={() => {
          setEditingStampId(null);
          setStampOpen(true);
        }}
        onOpenSignature={() => {
          setEditingSignatureId(null);
          setSignatureOpen(true);
        }}
        onRunOcr={() => void handleRunOcrForPage(activePage)}
        isOcrRunning={ocrState.running}
        ocrProgress={ocrState.progress}
        isPageEnhanced={isEnhancementActive(activePageEnhance)}
        onToggleQuickEnhance={handleToggleQuickEnhance}
        onDownloadPdf={handleDownloadPdf}
        onDownloadImage={handleDownloadImage}
        isExporting={isExporting}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
      />

      <div className="studio-body">
        <PageSidebar
          pagePlan={present.pagePlan}
          activePageId={activePageId}
          pdfProxies={pdfProxies}
          edits={present.edits}
          onSelectPage={(id) => {
            setActivePageId(id);
            setSelectedEditId(null);
          }}
          onMovePage={handleMovePage}
          onRotatePage={handleRotatePage}
          onDeletePage={handleDeletePage}
          onInsertBlankPage={handleInsertBlankPage}
          onMergePdfClick={() => mergeFileInputRef.current?.click()}
          onOpenImageToPdf={() => setImageToPdfOpen(true)}
          onOpenCleanPdf={() => setCleanPdfOpen(true)}
          onOpenInvoiceStudio={() => setInvoiceOpen(true)}
        />

        <PdfWorkspace
          activePage={activePage}
          activePageNumber={activePageIndex + 1}
          totalPages={present.pagePlan.length}
          documentSourceMode={documentSourceMode}
          pdfProxy={activeProxy}
          zoom={zoom}
          tool={tool}
          edits={present.edits}
          selectedEditId={selectedEditId}
          fontAliases={fontAliases}
          enhanceSettings={activePageEnhance}
          ocrLines={activeOcrLines}
          isOcrRunning={ocrState.running && ocrState.pageId === activePage?.id}
          ocrStatus={ocrState.status}
          ocrProgress={ocrState.progress}
          onNativeLinesChange={handleNativeLinesChange}
          onCanvasReady={handleCanvasReady}
          onRunOcr={() => void handleRunOcrForPage(activePage)}
          onQuickEnhance={handleToggleQuickEnhance}
          onSelectEdit={setSelectedEditId}
          onUpdateEdit={handleUpdateEdit}
          onClickExtractedLine={handleClickExtractedLine}
          onDragEditRegion={handleDragEditRegion}
          onCanvasAddText={handleCanvasAddText}
          onCanvasAddWhiteout={handleCanvasAddWhiteout}
          onOpenPdfClick={() => openFileInputRef.current?.click()}
          onOpenImageDirectClick={() => directImageInputRef.current?.click()}
          onOpenCleanPdf={() => setCleanPdfOpen(true)}
          onOpenInvoiceStudio={() => setInvoiceOpen(true)}
          onOpenImageToPdf={() => setImageToPdfOpen(true)}
          onOpenSample={handleOpenSample}
          onDropPdfFile={handleDropPdfFile}
          onDropDirectImageFile={handleOpenImageForEditing}
          onDropImageFiles={handleDropImageFiles}
          onEditStamp={(id) => {
            setEditingStampId(id);
            setStampOpen(true);
          }}
          onEditSignature={(id) => {
            setEditingSignatureId(id);
            setSignatureOpen(true);
          }}
        />

        <InspectorPanel
          hasDocument={hasDocument}
          totalPages={present.pagePlan.length}
          pageEdits={activePageEdits}
          selectedEdit={selectedEdit}
          activePageEnhance={activePageEnhance}
          detectedTextCount={activeDetectedCount}
          detectedTextSource={activeDetectedSource}
          isOcrRunning={ocrState.running}
          ocrStatus={ocrState.status}
          ocrProgress={ocrState.progress}
          customFonts={customFonts}
          isRegionInspecting={isRegionInspecting}
          onSelectEdit={setSelectedEditId}
          onUpdateEdit={(id, updater) => handleUpdateEdit(id, updater, true)}
          onDeleteEdit={handleDeleteEdit}
          onReplaceImageFile={(editId) => {
            replacingImageEditIdRef.current = editId;
            imageFileInputRef.current?.click();
          }}
          onSwapWithDemoLogo={handleSwapWithDemoLogo}
          onEditStamp={(id) => {
            setEditingStampId(id);
            setStampOpen(true);
          }}
          onEditSignature={(id) => {
            setEditingSignatureId(id);
            setSignatureOpen(true);
          }}
          onUpdatePageEnhance={handleUpdatePageEnhance}
          onApplyEnhanceToAllPages={handleApplyEnhanceToAllPages}
          onRunOcr={() => void handleRunOcrForPage(activePage)}
          onReinspectEdit={(id) => void handleReinspectEdit(id)}
          onUploadCustomFont={(file, editId) => void handleUploadCustomFont(file, editId)}
          onApplyPluginDefaults={handleApplyPluginDefaults}
          onTriggerPresetAction={handleTriggerPresetAction}
        />
      </div>

      <InvoiceModal
        isOpen={invoiceOpen}
        hasOpenDocument={hasDocument}
        onClose={() => setInvoiceOpen(false)}
        onOpenGeneratedPdf={loadNewPdfBytes}
        onAppendGeneratedPdf={mergePdfBytes}
        onNotify={showToast}
      />

      <CleanPdfModal
        isOpen={cleanPdfOpen}
        hasOpenDocument={hasDocument}
        onClose={() => setCleanPdfOpen(false)}
        onOpenCleanPdf={handleOpenCleanPdf}
        onAppendCleanPdf={mergePdfBytes}
        onNotify={showToast}
      />

      <ImageToPdfModal
        isOpen={imageToPdfOpen}
        hasOpenDocument={hasDocument}
        initialFiles={pendingConverterFiles}
        onClearInitialFiles={() => setPendingConverterFiles([])}
        onClose={() => setImageToPdfOpen(false)}
        onOpenGeneratedPdf={loadNewPdfBytes}
        onAppendGeneratedPdf={mergePdfBytes}
        onNotify={showToast}
      />

      <StampModal
        isOpen={stampOpen}
        initialEdit={editingStamp}
        onClose={() => {
          setStampOpen(false);
          setEditingStampId(null);
        }}
        onApply={handleApplyStamp}
      />

      <SignatureModal
        isOpen={signatureOpen}
        initialEdit={editingSignature}
        onClose={() => {
          setSignatureOpen(false);
          setEditingSignatureId(null);
        }}
        onApply={handleApplySignature}
      />

      {/* Hidden Local File Inputs */}
      <input
        ref={openFileInputRef}
        type="file"
        accept="application/pdf,.pdf,image/png,image/jpeg,image/webp,image/bmp,.png,.jpg,.jpeg,.webp,.bmp"
        style={{ display: 'none' }}
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) await handleDropPdfFile(file);
        }}
      />

      <input
        ref={directImageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/bmp,.png,.jpg,.jpeg,.webp,.bmp"
        style={{ display: 'none' }}
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) await handleOpenImageForEditing(file);
        }}
      />

      <input
        ref={mergeFileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        style={{ display: 'none' }}
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          const bytes = new Uint8Array(await file.arrayBuffer());
          if (!hasDocument) {
            await loadNewPdfBytes(bytes, file.name);
          } else {
            await mergePdfBytes(bytes, file.name);
          }
        }}
      />

      <input
        ref={imageFileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
        style={{ display: 'none' }}
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) await handleImageFileSelected(file);
        }}
      />

      {toast && (
        <div className="toast-banner" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}
