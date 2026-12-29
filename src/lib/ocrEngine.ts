import { getStandardFontKey } from './fontMatcher';
import { inspectTextStyleFromCanvas, inspectTextStyleFromPixels } from './fontStyleBrain';
import { createEnhanceSettings, enhanceCanvasInPlace } from './documentEnhancer';
import type { LoadedPdfProxy } from './pdfInspector';
import type {
  ExtractedTextLine,
  RotationDelta,
  StyleBrainAnalysis
} from './types';

export interface OcrWordToken {
  text: string;
  confidence: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  baselineY?: number;
  fontName?: string;
}

export interface OcrPhraseCluster {
  text: string;
  confidence: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  baselineY: number;
  fontName: string;
}

export interface OcrProgressUpdate {
  status: string;
  progress: number;
}

function isFieldDelimiterWord(word: string): boolean {
  return /[:：]\s*-?$/.test(word.trim());
}

function isPlaceholderToken(word: string): boolean {
  const t = word.trim();
  return /^[«<\[{]/.test(t) || /[»>\]}]$/.test(t);
}

/**
 * Pure column- and form-aware phrase grouper for OCR words.
 * Keeps distinct table columns (e.g. 3-column fee vouchers, invoices) and
 * label/value pairs (e.g. "Student Name:-" vs "«Name»") cleanly separated
 * so users can click and edit individual fields without overwriting borders
 * or neighboring columns.
 */
export function groupOcrWordsIntoPhrases(words: OcrWordToken[]): OcrPhraseCluster[] {
  const cleaned = words
    .map((w) => ({
      ...w,
      text: (w.text || '').trim()
    }))
    .filter((w) => {
      if (!w.text) return false;
      const bw = w.x1 - w.x0;
      const bh = w.y1 - w.y0;
      if (bw < 2 || bh < 4) return false;
      // Drop pure single-character punctuation/border noise unless high confidence alphanumeric
      if (w.text.length === 1 && !/[A-Za-z0-9]/.test(w.text) && w.confidence < 70) {
        return false;
      }
      if (w.confidence < 18 && w.text.length <= 2) return false;
      return true;
    });

  if (cleaned.length === 0) return [];

  // Sort top-to-bottom by vertical midpoint, then left-to-right
  cleaned.sort((a, b) => {
    const aMid = (a.y0 + a.y1) / 2;
    const bMid = (b.y0 + b.y1) / 2;
    const minH = Math.min(a.y1 - a.y0, b.y1 - b.y0);
    if (Math.abs(aMid - bMid) <= Math.max(4, minH * 0.55)) {
      return a.x0 - b.x0;
    }
    return aMid - bMid;
  });

  const phrases: Array<{ words: OcrWordToken[] }> = [];

  for (const word of cleaned) {
    const wordH = Math.max(4, word.y1 - word.y0);
    const wordMidY = (word.y0 + word.y1) / 2;

    // Find the best existing phrase on the same horizontal line immediately to the left
    let bestPhrase: { words: OcrWordToken[] } | null = null;
    let bestGap = Number.POSITIVE_INFINITY;

    for (let i = phrases.length - 1; i >= Math.max(0, phrases.length - 12); i -= 1) {
      const candidate = phrases[i];
      const last = candidate.words[candidate.words.length - 1];
      const lastH = Math.max(4, last.y1 - last.y0);
      const lastMidY = (last.y0 + last.y1) / 2;
      const refH = Math.min(wordH, lastH);

      // Must share roughly the same visual baseline/midline & similar font size
      const sameRow = Math.abs(wordMidY - lastMidY) <= Math.max(4, refH * 0.55);
      const similarSize = Math.max(wordH, lastH) / Math.max(1, refH) <= 1.7;
      if (!sameRow || !similarSize) continue;

      const gap = word.x0 - last.x1;
      // Split across columns or wide gaps (conservative 1.15x line height)
      const maxGap = Math.max(6, refH * 1.15);
      if (gap < -refH * 0.35 || gap > maxGap) continue;

      // Split form label ("Student Name:-", "Date:") from editable value ("«Name»", "03-07-2025")
      if (isFieldDelimiterWord(last.text) && (gap > refH * 0.25 || isPlaceholderToken(word.text))) {
        continue;
      }
      // Keep placeholders like «Name» or «M_1st_Installment» cleanly isolated for 1-click editing
      if (isPlaceholderToken(word.text) !== isPlaceholderToken(last.text) && gap > refH * 0.15) {
        continue;
      }

      if (gap < bestGap) {
        bestGap = gap;
        bestPhrase = candidate;
      }
    }

    if (bestPhrase) {
      bestPhrase.words.push(word);
    } else {
      phrases.push({ words: [word] });
    }
  }

  return phrases.map((group) => {
    const ws = group.words;
    const x0 = Math.min(...ws.map((w) => w.x0));
    const y0 = Math.min(...ws.map((w) => w.y0));
    const x1 = Math.max(...ws.map((w) => w.x1));
    const y1 = Math.max(...ws.map((w) => w.y1));
    const avgConf = ws.reduce((sum, w) => sum + w.confidence, 0) / ws.length;
    const baseValues = ws
      .map((w) => w.baselineY)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= y0 && v <= y1 + 8);
    const baselineY =
      baseValues.length > 0
        ? baseValues.reduce((s, v) => s + v, 0) / baseValues.length
        : y1 - (y1 - y0) * 0.16;
    const firstFont = ws.find((w) => w.fontName)?.fontName || '';

    return {
      text: ws.map((w) => w.text).join(' '),
      confidence: Math.round(avgConf),
      x0,
      y0,
      x1,
      y1,
      baselineY,
      fontName: firstFont
    };
  });
}

type TesseractWorkerLike = {
  recognize: (
    image: HTMLCanvasElement,
    options?: Record<string, unknown>,
    output?: Record<string, boolean>
  ) => Promise<{
    data: {
      blocks?: Array<{
        paragraphs?: Array<{
          lines?: Array<{
            baseline?: { y0?: number; y1?: number };
            words?: Array<{
              text?: string;
              confidence?: number;
              bbox?: { x0: number; y0: number; x1: number; y1: number };
              font_name?: string;
            }>;
          }>;
        }>;
      }> | null;
    };
  }>;
  setParameters?: (params: Record<string, string>) => Promise<unknown>;
};

let sharedWorkerPromise: Promise<TesseractWorkerLike> | null = null;
let activeProgressHandler: ((update: OcrProgressUpdate) => void) | null = null;

/**
 * Quietly pre-warms the local WASM OCR worker in the background so scanning
 * images or dragging over text feels instantaneous.
 */
export function prewarmLocalOcrWorker(): void {
  if (typeof window === 'undefined' || sharedWorkerPromise) return;
  void getLocalOcrWorker().catch(() => {
    // Silent background prewarm — surface errors only when user explicitly invokes OCR
  });
}

async function getLocalOcrWorker(): Promise<TesseractWorkerLike> {
  if (!sharedWorkerPromise) {
    sharedWorkerPromise = (async () => {
      const Tesseract = await import('tesseract.js');
      const worker = await Tesseract.createWorker('eng', 1, {
        logger: (msg: { status?: string; progress?: number }) => {
          if (activeProgressHandler) {
            activeProgressHandler({
              status: msg.status || 'Recognizing text...',
              progress: typeof msg.progress === 'number' ? msg.progress : 0
            });
          }
        }
      });
      await worker.setParameters({
        preserve_interword_spaces: '1',
        user_defined_dpi: '240'
      });
      return worker as unknown as TesseractWorkerLike;
    })().catch((err) => {
      sharedWorkerPromise = null;
      throw err;
    });
  }
  return sharedWorkerPromise;
}

/**
 * Ultra-fast (~150-350ms) single-region OCR + Visual Font/Color Style Brain
 * on a user-dragged box directly from the rendered page canvas.
 */
export async function runFastRegionOcrAndInspect(
  canvas: HTMLCanvasElement,
  vpRect: { x: number; y: number; width: number; height: number },
  dpr: number
): Promise<{ text: string; styleAnalysis: StyleBrainAnalysis }> {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const styleAnalysis = inspectTextStyleFromCanvas(ctx, vpRect, dpr);

  if (!ctx || vpRect.width < 6 || vpRect.height < 6) {
    return { text: '', styleAnalysis };
  }

  const pad = Math.max(6, Math.round(8 * dpr));
  const sx = Math.max(0, Math.floor(vpRect.x * dpr) - pad);
  const sy = Math.max(0, Math.floor(vpRect.y * dpr) - pad);
  const sw = Math.max(4, Math.min(canvas.width - sx, Math.ceil(vpRect.width * dpr) + pad * 2));
  const sh = Math.max(4, Math.min(canvas.height - sy, Math.ceil(vpRect.height * dpr) + pad * 2));

  // Upscale tiny selections to ~140px height so Tesseract reads single words crisply in <250ms
  const scaleUp = sh < 90 ? Math.min(3, Math.max(1.5, 110 / sh)) : 1;
  const cropCanvas = document.createElement('canvas');
  cropCanvas.width = Math.max(16, Math.round(sw * scaleUp));
  cropCanvas.height = Math.max(16, Math.round(sh * scaleUp));
  const cctx = cropCanvas.getContext('2d', { willReadFrequently: true });
  if (!cctx) return { text: '', styleAnalysis };

  cctx.imageSmoothingEnabled = true;
  cctx.imageSmoothingQuality = 'high';
  cctx.fillStyle = styleAnalysis.bgHex || '#ffffff';
  cctx.fillRect(0, 0, cropCanvas.width, cropCanvas.height);
  cctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, cropCanvas.width, cropCanvas.height);
  enhanceCanvasInPlace(cropCanvas, createEnhanceSettings('crisp-document'));

  try {
    const worker = await getLocalOcrWorker();
    const res = await worker.recognize(cropCanvas, {}, { blocks: true });
    const tokens: string[] = [];
    for (const block of res.data.blocks ?? []) {
      for (const para of block.paragraphs ?? []) {
        for (const line of para.lines ?? []) {
          const lineWords = (line.words ?? [])
            .map((w) => (w.text || '').trim())
            .filter(Boolean);
          if (lineWords.length > 0) tokens.push(lineWords.join(' '));
        }
      }
    }
    const recognizedText = tokens.join('\n').trim();
    const refinedStyle = recognizedText
      ? inspectTextStyleFromCanvas(ctx, vpRect, dpr, { textHint: recognizedText })
      : styleAnalysis;
    return { text: recognizedText, styleAnalysis: refinedStyle };
  } catch {
    return { text: '', styleAnalysis };
  }
}

/**
 * Runs 100% in-browser WASM OCR over a rendered PDF or Direct-Image page at
 * speed-optimized adaptive resolution (~1600px long edge = 2.5x faster) and
 * executes the Visual Font & Color Brain on every detected phrase.
 */
export async function runLocalOcrOnPdfPage(
  pdfDoc: LoadedPdfProxy,
  pageNumber1Based: number,
  pagePlanId: string,
  options: {
    rotationDelta?: RotationDelta;
    displayCanvas?: HTMLCanvasElement | null;
    displayScale?: number;
    displayDpr?: number;
    preserveExactColor?: boolean;
    onProgress?: (update: OcrProgressUpdate) => void;
  } = {}
): Promise<ExtractedTextLine[]> {
  const page = await pdfDoc.getPage(pageNumber1Based);
  const baseRotation = page.rotate || 0;
  const totalRotation = (baseRotation + (options.rotationDelta ?? 0)) % 360;
  const unscaled = page.getViewport({ scale: 1, rotation: totalRotation });

  // Adaptive fast OCR scale (~1650px long edge: 2.5x fewer pixels -> 2.5-3x faster, crisp accuracy)
  const maxPt = Math.max(unscaled.width, unscaled.height, 1);
  const ocrScale = Math.max(1.7, Math.min(2.6, 1650 / maxPt));
  const ocrViewport = page.getViewport({ scale: ocrScale, rotation: totalRotation });

  const ocrCanvas = document.createElement('canvas');
  ocrCanvas.width = Math.max(1, Math.floor(ocrViewport.width));
  ocrCanvas.height = Math.max(1, Math.floor(ocrViewport.height));
  const ocrCtx = ocrCanvas.getContext('2d', { willReadFrequently: true });
  if (!ocrCtx) {
    throw new Error('Canvas 2D context unavailable for local OCR.');
  }

  ocrCtx.fillStyle = '#ffffff';
  ocrCtx.fillRect(0, 0, ocrCanvas.width, ocrCanvas.height);

  options.onProgress?.({ status: 'Preparing fast scan canvas...', progress: 0.08 });
  await page.render({ canvasContext: ocrCtx, viewport: ocrViewport }).promise;

  // Preserve original un-enhanced pixels for true font/ink/paper/vintage style inspection!
  const originalPixels = ocrCtx.getImageData(0, 0, ocrCanvas.width, ocrCanvas.height);

  // Boost scan contrast for fast accurate OCR recognition
  enhanceCanvasInPlace(ocrCanvas, createEnhanceSettings('crisp-document'));

  options.onProgress?.({ status: 'Scanning text with local WASM OCR...', progress: 0.16 });
  activeProgressHandler = (u) => {
    options.onProgress?.({
      status: u.status,
      progress: 0.16 + Math.max(0, Math.min(1, u.progress)) * 0.78
    });
  };

  let rawWords: OcrWordToken[] = [];
  try {
    const worker = await getLocalOcrWorker();
    const res = await worker.recognize(ocrCanvas, {}, { blocks: true });
    const blocks = res.data.blocks ?? [];

    for (const block of blocks) {
      for (const para of block.paragraphs ?? []) {
        for (const line of para.lines ?? []) {
          const lineBaseY =
            line.baseline && typeof line.baseline.y0 === 'number' && typeof line.baseline.y1 === 'number'
              ? (line.baseline.y0 + line.baseline.y1) / 2
              : undefined;
          for (const word of line.words ?? []) {
            if (!word.bbox || !word.text) continue;
            rawWords.push({
              text: word.text,
              confidence: typeof word.confidence === 'number' ? word.confidence : 60,
              x0: word.bbox.x0,
              y0: word.bbox.y0,
              x1: word.bbox.x1,
              y1: word.bbox.y1,
              baselineY: lineBaseY,
              fontName: word.font_name
            });
          }
        }
      }
    }
  } finally {
    activeProgressHandler = null;
  }

  options.onProgress?.({ status: 'Inspecting fonts, weights & exact colors...', progress: 0.95 });
  const phrases = groupOcrWordsIntoPhrases(rawWords);
  const pageHeightPt = unscaled.height;
  const pageWidthPt = unscaled.width;
  const preserveExactColor = options.preserveExactColor ?? true;

  const extracted: ExtractedTextLine[] = [];

  for (let i = 0; i < phrases.length; i += 1) {
    const phrase = phrases[i];
    const pdfX = Math.max(0, phrase.x0 / ocrScale);
    const pdfWidth = Math.max(6, (phrase.x1 - phrase.x0) / ocrScale);
    const pdfHeight = Math.max(6, (phrase.y1 - phrase.y0) / ocrScale);
    const pdfTopY = pageHeightPt - phrase.y0 / ocrScale;
    const pdfY = Math.max(0, pdfTopY - pdfHeight);
    const baselineY = Math.max(
      pdfY + 1,
      Math.min(pdfTopY - 1, pageHeightPt - phrase.baselineY / ocrScale)
    );

    if (pdfX > pageWidthPt || pdfY > pageHeightPt) continue;

    const hasCapOrAsc = /[A-Z0-9bdfhklt()[\]/«»$£€#:-]/.test(phrase.text);
    const hasDesc = /[gjpqy,;_()]/.test(phrase.text);
    const heightToEmDivisor =
      hasCapOrAsc && hasDesc ? 0.88 : hasCapOrAsc ? 0.69 : hasDesc ? 0.72 : 0.54;
    const fontSizePt = Number(
      Math.max(6.5, Math.min(72, pdfHeight / heightToEmDivisor)).toFixed(1)
    );
    const calibratedBaselineY = hasDesc
      ? Number(Math.max(pdfY + fontSizePt * 0.14, baselineY).toFixed(2))
      : Number((pdfY + fontSizePt * 0.04).toFixed(2));

    // Run real Visual Font & Color Brain over the un-enhanced original pixel box!
    const styleAnalysis = inspectTextStyleFromPixels(
      originalPixels.data,
      ocrCanvas.width,
      ocrCanvas.height,
      {
        x: phrase.x0,
        y: phrase.y0,
        width: phrase.x1 - phrase.x0,
        height: phrase.y1 - phrase.y0
      },
      {
        textHint: phrase.text,
        rawFontHint: phrase.fontName
      }
    );

    const family = styleAnalysis.standardFallback;
    const inkHex = preserveExactColor ? styleAnalysis.exactInkHex : styleAnalysis.crispInkHex;
    const displayLabel = styleAnalysis.fontLabel;

    extracted.push({
      id: `${pagePlanId}-ocr-${i}`,
      pagePlanId,
      text: phrase.text,
      pdfX: Number(pdfX.toFixed(2)),
      pdfY: Number(pdfY.toFixed(2)),
      baselineY: calibratedBaselineY,
      pdfWidth: Number(pdfWidth.toFixed(2)),
      pdfHeight: Number(pdfHeight.toFixed(2)),
      fontSizePt,
      fontMatch: {
        family,
        bold: styleAnalysis.bold,
        italic: styleAnalysis.italic,
        fontKey: getStandardFontKey(family, styleAnalysis.bold, styleAnalysis.italic),
        rawPdfFontName: phrase.fontName || 'Visual-Brain',
        cleanedFontName: `${displayLabel} (${styleAnalysis.confidencePct}%)`,
        confidence: styleAnalysis.confidencePct >= 88 ? 'exact' : 'family',
        displayLabel: `${displayLabel}${styleAnalysis.bold ? ' Bold' : ''}${styleAnalysis.italic ? ' Italic' : ''}`
      },
      inkHex,
      bgHex: styleAnalysis.bgHex,
      source: 'ocr',
      confidence: phrase.confidence,
      styleAnalysis
    });
  }

  options.onProgress?.({ status: 'Complete', progress: 1 });
  return extracted;
}
