import {
  enrichCrispInkHex,
  estimateBoldFromPixels,
  estimateInkAndBackgroundFromCanvas,
  formatFontDisplayLabel,
  getStandardFontKey
} from './fontMatcher';
import { createEnhanceSettings, enhanceCanvasInPlace } from './documentEnhancer';
import type { LoadedPdfProxy } from './pdfInspector';
import type {
  ExtractedTextLine,
  RotationDelta,
  StandardFontFamily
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

function guessStandardFamily(rawFontName: string, text: string): StandardFontFamily {
  const lower = (rawFontName || '').toLowerCase();
  if (/courier|mono|consolas|code/.test(lower)) return 'courier';
  if (/times|serif|georgia|garamond|cambria|roman|book/.test(lower)) return 'times';
  if (/arial|helvetica|sans|calibri|roboto|inter|verdana/.test(lower)) return 'helvetica';
  // Formal vouchers, certificates, and forms with guillemets / academic labels look best in Times Serif
  if (/[«»]|college|university|certificate|account|student|voucher|installment/i.test(text)) {
    return 'times';
  }
  return 'helvetica';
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
        user_defined_dpi: '300'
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
 * Runs 100% in-browser WASM OCR over a rendered PDF page (at upscaled crisp
 * resolution) and returns font-, bold-, background-, and crisp-ink-matched
 * ExtractedTextLine hitboxes ready for instant click-to-edit.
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
    onProgress?: (update: OcrProgressUpdate) => void;
  } = {}
): Promise<ExtractedTextLine[]> {
  const page = await pdfDoc.getPage(pageNumber1Based);
  const baseRotation = page.rotate || 0;
  const totalRotation = (baseRotation + (options.rotationDelta ?? 0)) % 360;
  const unscaled = page.getViewport({ scale: 1, rotation: totalRotation });

  // Render an upscaled ~2400px-long-edge canvas so even small 7-9pt form text reads crisply
  const maxPt = Math.max(unscaled.width, unscaled.height, 1);
  const ocrScale = Math.max(2.0, Math.min(3.5, 2400 / maxPt));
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

  options.onProgress?.({ status: 'Rendering high-DPI scan for OCR...', progress: 0.08 });
  await page.render({ canvasContext: ocrCtx, viewport: ocrViewport }).promise;

  // Keep a clean copy of rendered image data before sharpening for accurate color/bold sampling
  const preEnhanceImageData = ocrCtx.getImageData(0, 0, ocrCanvas.width, ocrCanvas.height);

  // Boost scan contrast & sharpness before Tesseract sees it so tiny/dull text reads accurately
  enhanceCanvasInPlace(ocrCanvas, createEnhanceSettings('crisp-document'));

  options.onProgress?.({ status: 'Loading local browser OCR engine...', progress: 0.16 });
  activeProgressHandler = (u) => {
    options.onProgress?.({
      status: u.status,
      progress: 0.16 + Math.max(0, Math.min(1, u.progress)) * 0.8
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

  options.onProgress?.({ status: 'Matching fonts & ink colors...', progress: 0.97 });
  const phrases = groupOcrWordsIntoPhrases(rawWords);
  const pageHeightPt = unscaled.height;
  const pageWidthPt = unscaled.width;

  const displayCtx = options.displayCanvas
    ? options.displayCanvas.getContext('2d', { willReadFrequently: true })
    : null;
  const displayScale = options.displayScale ?? 1;
  const displayDpr = options.displayDpr ?? 1;

  // Estimate dominant document font family across detected text (e.g., academic forms -> Times)
  const sampleJoined = phrases.slice(0, 20).map((p) => p.text).join(' ');
  const docDefaultFamily = guessStandardFamily('', sampleJoined);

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

    // Tesseract word bboxes wrap tight visible ink (cap-height ~0.70em without
    // descenders, ~0.88em with descenders g/j/p/q/y, or ~0.52em if all-lowercase
    // x-height). Convert back to exact PDF em-size so replaced text matches surrounding
    // printed text 1:1.
    const hasCapOrAsc = /[A-Z0-9bdfhklt()[\]/«»$£€#:-]/.test(phrase.text);
    const hasDesc = /[gjpqy,;_()]/.test(phrase.text);
    const heightToEmDivisor =
      hasCapOrAsc && hasDesc ? 0.88 : hasCapOrAsc ? 0.69 : hasDesc ? 0.72 : 0.54;
    const fontSizePt = Number(
      Math.max(6.5, Math.min(72, pdfHeight / heightToEmDivisor)).toFixed(1)
    );
    // Align typographic baseline cleanly: without descenders, tight ink bottom IS the baseline
    const calibratedBaselineY = hasDesc
      ? Number(Math.max(pdfY + fontSizePt * 0.14, baselineY).toFixed(2))
      : Number((pdfY + fontSizePt * 0.04).toFixed(2));

    // Sample background & ink directly from rendered page (prefer displayCanvas if enhanced)
    let rawInk = '#111111';
    let bgHex = '#ffffff';
    if (displayCtx) {
      const vpX = pdfX * displayScale;
      const vpY = (pageHeightPt - pdfY - pdfHeight) * displayScale;
      const sampled = estimateInkAndBackgroundFromCanvas(
        displayCtx,
        {
          x: vpX,
          y: vpY,
          width: pdfWidth * displayScale,
          height: pdfHeight * displayScale
        },
        displayDpr
      );
      rawInk = sampled.inkHex;
      bgHex = sampled.bgHex;
    }

    const inkHex = enrichCrispInkHex(rawInk, bgHex);
    const isBold = estimateBoldFromPixels(
      preEnhanceImageData.data,
      ocrCanvas.width,
      ocrCanvas.height,
      {
        x: phrase.x0,
        y: phrase.y0,
        width: phrase.x1 - phrase.x0,
        height: phrase.y1 - phrase.y0
      },
      bgHex
    );

    const family = phrase.fontName
      ? guessStandardFamily(phrase.fontName, phrase.text)
      : docDefaultFamily;
    const italic = /italic|oblique/i.test(phrase.fontName || '');
    const displayLabel = formatFontDisplayLabel(family, isBold, italic);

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
        bold: isBold,
        italic,
        fontKey: getStandardFontKey(family, isBold, italic),
        rawPdfFontName: phrase.fontName || 'OCR-Detected',
        cleanedFontName: `${displayLabel} (OCR)`,
        confidence: 'family',
        displayLabel
      },
      inkHex,
      bgHex,
      source: 'ocr',
      confidence: phrase.confidence
    });
  }

  options.onProgress?.({ status: 'Complete', progress: 1 });
  return extracted;
}
