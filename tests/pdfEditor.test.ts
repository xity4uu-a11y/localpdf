import { describe, expect, it } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import {
  detectFontMatch,
  enrichCrispInkHex,
  estimateBoldFromPixels,
  estimateInkAndBackgroundFromPixels,
  getCssFontStyle,
  getStandardFontKey,
  hexToRgb01,
  normalizeHexColor,
  rgb01ToHex,
  stripSubsetPrefix
} from '../src/lib/fontMatcher';
import {
  amountToWords,
  buildInvoicePdfBytes,
  calculateInvoiceTotals,
  formatMoney,
  type InvoiceDraft
} from '../src/lib/invoicePdfBuilder';
import {
  buildCleanPdfBaseAndEdits,
  buildCleanPdfDownloadBytes,
  FONT_STYLE_PRESETS,
  resolveCleanPageDimensions,
  unitToPoints,
  type CleanPdfConfig
} from '../src/lib/cleanPdfBuilder';
import {
  createEnhanceSettings,
  enhanceImageDataPixels,
  isEnhancementActive
} from '../src/lib/documentEnhancer';
import { groupOcrWordsIntoPhrases } from '../src/lib/ocrEngine';
import {
  EXTENDED_FONT_CATALOG,
  getResolvedCssFontStyle,
  inspectTextStyleFromPixels,
  isExtendedFontOrStyledPatch,
  toStandardFontFallback
} from '../src/lib/fontStyleBrain';
import {
  buildPdfFromImages,
  computePageAndImagePlacement,
  type ImagePageInput
} from '../src/lib/imageToPdf';
import {
  applyEditsAndExport,
  computeReplacePatchRect,
  detectImageFormat,
  pdfRectToViewportRect,
  sanitizeForWinAnsi,
  viewportPointToPdfPoint,
  viewportRectToPdfRect
} from '../src/lib/pdfEditor';
import {
  bytesToDataUrl,
  createMinimalSampleLogoPng,
  createSamplePdf
} from '../src/lib/samplePdf';
import { BUNDLED_PLUGINS, collectPluginFontAliases } from '../src/lib/presets';
import { validateAllPlugins } from '../scripts/validate-plugins.mjs';
import type { DocumentEdit, PagePlanItem, SourceDocument } from '../src/lib/types';

function startsWithPdfHeader(bytes: Uint8Array): boolean {
  const header = String.fromCharCode(...bytes.subarray(0, 5));
  return header === '%PDF-';
}

describe('fontMatcher — PDF font detection & typography mapping', () => {
  it('strips 6-letter PDF subset prefixes cleanly', () => {
    expect(stripSubsetPrefix('ABCDEF+Arial-BoldMT')).toBe('Arial-BoldMT');
    expect(stripSubsetPrefix('XYZQWE+TimesNewRomanPS-ItalicMT')).toBe('TimesNewRomanPS-ItalicMT');
    expect(stripSubsetPrefix('Helvetica-Bold')).toBe('Helvetica-Bold');
  });

  it('classifies subset Arial Bold as Helvetica Bold', () => {
    const match = detectFontMatch('ABCDEF+Arial-BoldMT');
    expect(match.family).toBe('helvetica');
    expect(match.bold).toBe(true);
    expect(match.italic).toBe(false);
    expect(match.fontKey).toBe('HelveticaBold');
    expect(match.displayLabel).toBe('Helvetica Bold');
  });

  it('classifies Times New Roman Italic and Georgia Bold as Times family', () => {
    const timesItalic = detectFontMatch('TimesNewRomanPS-ItalicMT');
    expect(timesItalic.family).toBe('times');
    expect(timesItalic.bold).toBe(false);
    expect(timesItalic.italic).toBe(true);
    expect(timesItalic.fontKey).toBe('TimesRomanItalic');

    const georgiaBold = detectFontMatch('KLMNOP+Georgia-BoldItalic');
    expect(georgiaBold.family).toBe('times');
    expect(georgiaBold.bold).toBe(true);
    expect(georgiaBold.italic).toBe(true);
    expect(georgiaBold.fontKey).toBe('TimesRomanBoldItalic');
  });

  it('classifies Courier, Consolas, and JetBrainsMono as Courier family', () => {
    const courier = detectFontMatch('CourierNewPS-BoldMT');
    expect(courier.family).toBe('courier');
    expect(courier.bold).toBe(true);
    expect(courier.fontKey).toBe('CourierBold');

    const jb = detectFontMatch('QWERAS+JetBrainsMono-Regular');
    expect(jb.family).toBe('courier');
    expect(jb.bold).toBe(false);
    expect(jb.fontKey).toBe('Courier');
  });

  it('respects custom plugin font aliases and CSS style mapping', () => {
    const aliases = collectPluginFontAliases();
    const charter = detectFontMatch('UVWXYZ+Charter-Bold', undefined, aliases);
    expect(charter.family).toBe('times');
    expect(charter.bold).toBe(true);

    const css = getCssFontStyle('times', true, true);
    expect(css.fontWeight).toBe(700);
    expect(css.fontStyle).toBe('italic');
    expect(css.fontFamily).toContain('serif');
    expect(getStandardFontKey('helvetica', false, true)).toBe('HelveticaOblique');
  });

  it('normalizes hex colors and converts RGB 0..1 cleanly', () => {
    expect(normalizeHexColor('#ABC')).toBe('#aabbcc');
    expect(normalizeHexColor('1D1D1F')).toBe('#1d1d1f');
    const rgb01 = hexToRgb01('#336699');
    expect(rgb01.r).toBeCloseTo(0.2, 2);
    expect(rgb01.g).toBeCloseTo(0.4, 2);
    expect(rgb01.b).toBeCloseTo(0.6, 2);
    expect(rgb01ToHex(rgb01)).toBe('#336699');
  });
});

describe('coordinate transforms & WinAnsi sanitization', () => {
  it('round-trips PDF rects and viewport rects with sub-pixel accuracy', () => {
    const pageH = 792;
    const scale = 1.5;
    const original = { x: 48, y: 640, width: 180, height: 32 };
    const vp = pdfRectToViewportRect(original, pageH, scale);
    const back = viewportRectToPdfRect(vp, pageH, scale);

    expect(back.x).toBeCloseTo(original.x, 5);
    expect(back.y).toBeCloseTo(original.y, 5);
    expect(back.width).toBeCloseTo(original.width, 5);
    expect(back.height).toBeCloseTo(original.height, 5);

    const pt = viewportPointToPdfPoint(90, 150, pageH, scale);
    expect(pt.pdfX).toBeCloseTo(60, 5);
    expect(pt.pdfY).toBeCloseTo(692, 5);
  });

  it('sanitizes unsupported Unicode codepoints while preserving WinAnsi punctuation', () => {
    const text = 'Invoice — Total: €1,250.00 → Paid';
    const sanitized = sanitizeForWinAnsi(text);
    expect(sanitized).toBe('Invoice — Total: €1,250.00 -> Paid');
  });
});

describe('samplePdf & real PNG generator', () => {
  it('generates a valid 2-page sample PDF loadable by pdf-lib', async () => {
    const bytes = await createSamplePdf();
    expect(bytes.byteLength).toBeGreaterThan(1000);
    expect(startsWithPdfHeader(bytes)).toBe(true);

    const loaded = await PDFDocument.load(bytes);
    expect(loaded.getPageCount()).toBe(2);
    const { width, height } = loaded.getPage(0).getSize();
    expect(width).toBe(612);
    expect(height).toBe(792);
  });

  it('generates a real spec-compliant PNG buffer embeddable in pdf-lib', async () => {
    const pngBytes = createMinimalSampleLogoPng();
    expect(detectImageFormat(pngBytes, 'image/jpeg')).toBe('png');
    expect(Array.from(pngBytes.subarray(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);

    const doc = await PDFDocument.create();
    const embedded = await doc.embedPng(pngBytes);
    expect(embedded.width).toBe(64);
    expect(embedded.height).toBe(64);
    expect(bytesToDataUrl(pngBytes, 'image/png')).toMatch(/^data:image\/png;base64,/);
  });
});

describe('pdfEditor — end-to-end non-destructive edit, page ops & merge pipeline', () => {
  it('applies text replacement, new text, logo cover+embed, whiteout, shapes, signatures, page reorder, rotation, blank page, deletion, and PDF merge', async () => {
    // 1. Generate primary 2-page sample PDF
    const primaryBytes = await createSamplePdf();

    // 2. Generate secondary 1-page PDF to merge
    const secondaryDoc = await PDFDocument.create();
    const helv = await secondaryDoc.embedFont(StandardFonts.Helvetica);
    const secPage = secondaryDoc.addPage([612, 792]);
    secPage.drawText('Appendix A — Merged Locally', { x: 54, y: 720, size: 14, font: helv });
    const secondaryBytes = await secondaryDoc.save();

    const sources: SourceDocument[] = [
      { id: 'src-1', name: 'sample.pdf', bytes: primaryBytes, pageCount: 2 },
      { id: 'src-2', name: 'appendix.pdf', bytes: secondaryBytes, pageCount: 1 }
    ];

    // Reorder: start with Page 2 (rotated 90°), then Page 1, then a Blank Page, then Merged Appendix
    // (and simulate deleting an intermediate page by leaving only these 4)
    const pagePlan: PagePlanItem[] = [
      { id: 'p-reordered-2', sourceDocId: 'src-1', sourcePageIndex: 1, rotationDelta: 90 },
      { id: 'p-reordered-1', sourceDocId: 'src-1', sourcePageIndex: 0, rotationDelta: 0 },
      {
        id: 'p-blank',
        sourceDocId: 'blank',
        sourcePageIndex: 0,
        rotationDelta: 0,
        isBlank: true,
        blankWidthPt: 595,
        blankHeightPt: 842
      },
      { id: 'p-merged-appendix', sourceDocId: 'src-2', sourcePageIndex: 0, rotationDelta: 180 }
    ];

    const logoPng = createMinimalSampleLogoPng();
    const logoDataUrl = bytesToDataUrl(logoPng, 'image/png');

    const edits: DocumentEdit[] = [
      // Same-font text replacement on Invoice page
      {
        id: 'e-replace',
        kind: 'replace-text',
        pagePlanId: 'p-reordered-1',
        originalText: 'Northwind Design Co.',
        text: 'Harborline Studio LLC',
        patchRect: { x: 96, y: 730, width: 190, height: 22 },
        pdfX: 96,
        baselineY: 734,
        fontFamily: 'helvetica',
        bold: true,
        italic: false,
        fontSizePt: 18,
        colorHex: '#111827',
        backgroundHex: '#ffffff',
        paddingPt: 2,
        coverOriginal: true,
        detectedFontLabel: 'Helvetica Bold · 18pt'
      },
      // Multi-line new text block with background fill
      {
        id: 'e-add-text',
        kind: 'add-text',
        pagePlanId: 'p-reordered-1',
        text: 'STATUS: PAID IN FULL\nRef #ACH-8841',
        pdfX: 400,
        pdfY: 660,
        fontFamily: 'courier',
        bold: true,
        italic: false,
        fontSizePt: 10,
        colorHex: '#1e7e34',
        backgroundHex: '#edf7f0',
        opacity: 1
      },
      // Logo replacement with opaque backing rectangle covering underlying logo
      {
        id: 'e-logo',
        kind: 'image',
        pagePlanId: 'p-reordered-1',
        name: 'harborline-mark.png',
        bytes: logoPng,
        mimeType: 'image/png',
        previewDataUrl: logoDataUrl,
        pdfX: 48,
        pdfY: 716,
        pdfWidth: 38,
        pdfHeight: 38,
        aspectRatio: 1,
        lockAspectRatio: true,
        coverUnderlying: true,
        coverColorHex: '#ffffff',
        opacity: 1
      },
      // Whiteout cover patch
      {
        id: 'e-whiteout',
        kind: 'shape',
        pagePlanId: 'p-reordered-1',
        shapeType: 'whiteout',
        pdfX: 48,
        pdfY: 242,
        pdfWidth: 420,
        pdfHeight: 16,
        fillHex: '#ffffff',
        strokeHex: '#000000',
        strokeWidthPt: 0,
        opacity: 1
      },
      // Bordered rectangle + horizontal line on blank page
      {
        id: 'e-rect',
        kind: 'shape',
        pagePlanId: 'p-blank',
        shapeType: 'rect',
        pdfX: 48,
        pdfY: 700,
        pdfWidth: 220,
        pdfHeight: 60,
        fillHex: '#f5f5f7',
        strokeHex: '#1d1d1f',
        strokeWidthPt: 1,
        opacity: 0.95
      },
      {
        id: 'e-line',
        kind: 'shape',
        pagePlanId: 'p-blank',
        shapeType: 'line',
        pdfX: 48,
        pdfY: 660,
        pdfWidth: 500,
        pdfHeight: 4,
        fillHex: '#ffffff',
        strokeHex: '#71717a',
        strokeWidthPt: 1,
        opacity: 1
      },
      // Drawn PNG signature on Invoice page
      {
        id: 'e-sig-drawn',
        kind: 'signature',
        pagePlanId: 'p-reordered-1',
        mode: 'drawn',
        pngBytes: logoPng,
        previewDataUrl: logoDataUrl,
        fontFamily: 'times',
        fontSizePt: 18,
        inkHex: '#18181b',
        pdfX: 52,
        pdfY: 122,
        pdfWidth: 140,
        pdfHeight: 42,
        showBaseline: false
      },
      // Typed vector italic signature on merged Appendix page
      {
        id: 'e-sig-typed',
        kind: 'signature',
        pagePlanId: 'p-merged-appendix',
        mode: 'typed',
        typedText: 'Jordan Ellis',
        fontFamily: 'times',
        fontSizePt: 20,
        inkHex: '#1e3a8a',
        pdfX: 54,
        pdfY: 100,
        pdfWidth: 180,
        pdfHeight: 44,
        showBaseline: true
      }
    ];

    const exportedBytes = await applyEditsAndExport(sources, pagePlan, edits);
    expect(startsWithPdfHeader(exportedBytes)).toBe(true);
    expect(exportedBytes.byteLength).toBeGreaterThan(primaryBytes.byteLength);

    // Re-parse exported PDF in pdf-lib to verify structural integrity
    const reloaded = await PDFDocument.load(exportedBytes, { updateMetadata: false });
    expect(reloaded.getPageCount()).toBe(4);
    expect(reloaded.getCreator()).toBe('localpdf');
    expect(reloaded.getProducer()).toContain('localpdf');

    // Verify rotations
    expect(reloaded.getPage(0).getRotation().angle).toBe(90);
    expect(reloaded.getPage(1).getRotation().angle).toBe(0);
    expect(reloaded.getPage(2).getRotation().angle).toBe(0);
    expect(reloaded.getPage(3).getRotation().angle).toBe(180);

    // Verify custom blank page A4 size preserved
    const blankSize = reloaded.getPage(2).getSize();
    expect(blankSize.width).toBe(595);
    expect(blankSize.height).toBe(842);

    // Verify deleting a page reduces exported page count cleanly
    const afterDelete = await applyEditsAndExport(
      sources,
      pagePlan.filter((p) => p.id !== 'p-blank'),
      edits
    );
    const reloadedAfterDelete = await PDFDocument.load(afterDelete);
    expect(reloadedAfterDelete.getPageCount()).toBe(3);
  });

  it('throws cleanly if pagePlan is empty', async () => {
    await expect(applyEditsAndExport([], [], [])).rejects.toThrow(/zero pages/i);
  });
});

describe('striped table color sampling & compact patch bounds', () => {
  function createRgbaBuffer(
    width: number,
    height: number,
    fill: [number, number, number]
  ): Uint8ClampedArray {
    const buf = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      buf[i * 4] = fill[0];
      buf[i * 4 + 1] = fill[1];
      buf[i * 4 + 2] = fill[2];
      buf[i * 4 + 3] = 255;
    }
    return buf;
  }

  function paintRect(
    buf: Uint8ClampedArray,
    bufW: number,
    x0: number,
    y0: number,
    w: number,
    h: number,
    color: [number, number, number]
  ) {
    for (let y = y0; y < y0 + h; y++) {
      for (let x = x0; x < x0 + w; x++) {
        const idx = (y * bufW + x) * 4;
        buf[idx] = color[0];
        buf[idx + 1] = color[1];
        buf[idx + 2] = color[2];
        buf[idx + 3] = 255;
      }
    }
  }

  it('recovers pure white background and crisp ink on a white row touching adjacent gray zebra stripes', () => {
    const w = 120;
    const h = 30;
    // Alternating table: gray stripes above (y=0..9) and below (y=20..29), white row in middle (y=10..19)
    const buf = createRgbaBuffer(w, h, [229, 229, 229]); // #e5e5e5
    paintRect(buf, w, 0, 10, w, 10, [255, 255, 255]); // white row

    // Paint anti-aliased halos + crisp black glyph strokes inside the white row
    for (let gx = 12; gx < 104; gx += 12) {
      paintRect(buf, w, gx - 1, 12, 4, 6, [175, 175, 175]); // anti-aliased edge halo
      paintRect(buf, w, gx, 12, 2, 6, [0, 0, 0]); // solid black core stroke
    }

    // Even when bounding rect touches 1px of adjacent gray stripes top & bottom, modal background stays #ffffff
    const res = estimateInkAndBackgroundFromPixels(buf, w, h, {
      x: 8,
      y: 9,
      width: 104,
      height: 12
    });
    expect(res.bgHex).toBe('#ffffff');
    expect(res.inkHex).toBe('#000000');
  });

  it('recovers exact gray stripe background on a shaded zebra row sandwiched between white rows', () => {
    const w = 100;
    const h = 30;
    const buf = createRgbaBuffer(w, h, [255, 255, 255]);
    paintRect(buf, w, 0, 10, w, 10, [229, 229, 229]); // #e5e5e5 shaded row
    for (let gx = 10; gx < 88; gx += 10) {
      paintRect(buf, w, gx, 12, 2, 6, [17, 17, 17]); // #111111 text
    }

    const res = estimateInkAndBackgroundFromPixels(buf, w, h, {
      x: 6,
      y: 10,
      width: 88,
      height: 10
    });
    expect(res.bgHex).toBe('#e5e5e5');
    expect(res.inkHex).toBe('#111111');
  });

  it('keeps crisp dark ink on narrow numeric cells and recovers dark banner + light ink', () => {
    // Narrow numeric cell ("0.01" ~ 18x10 px)
    const bufNarrow = createRgbaBuffer(26, 12, [255, 255, 255]);
    paintRect(bufNarrow, 26, 6, 3, 2, 6, [18, 18, 18]);
    paintRect(bufNarrow, 26, 12, 3, 2, 6, [18, 18, 18]);
    paintRect(bufNarrow, 26, 17, 3, 2, 6, [18, 18, 18]);
    const narrow = estimateInkAndBackgroundFromPixels(bufNarrow, 26, 12, {
      x: 4,
      y: 1,
      width: 18,
      height: 10
    });
    expect(narrow.bgHex).toBe('#ffffff');
    expect(narrow.inkHex).toBe('#121212');

    // Dark header banner (#18181b) with white text (#ffffff)
    const bufDark = createRgbaBuffer(80, 20, [24, 24, 27]);
    for (let gx = 10; gx < 68; gx += 10) {
      paintRect(bufDark, 80, gx, 5, 2, 10, [255, 255, 255]);
    }
    const dark = estimateInkAndBackgroundFromPixels(bufDark, 80, 20, {
      x: 6,
      y: 2,
      width: 68,
      height: 16
    });
    expect(dark.bgHex).toBe('#18181b');
    expect(dark.inkHex).toBe('#ffffff');
  });

  it('keeps vertical cover patch bounds tight for compact table rows', () => {
    const patch = computeReplacePatchRect({
      patchRect: { x: 120, y: 400, width: 42, height: 9.2 },
      baselineY: 401.76,
      fontSizePt: 8,
      paddingPt: 1
    });
    expect(patch.x).toBe(119);
    expect(patch.width).toBe(44);
    // Vertical height stays well inside a compact 11pt table row
    expect(patch.height).toBeLessThanOrEqual(10.5);
  });
});

describe('community preset plugins validation', () => {
  it('loads all 5 bundled plugins and passes strict schema validation', () => {
    expect(BUNDLED_PLUGINS.length).toBe(5);
    const results = validateAllPlugins();
    expect(results.length).toBe(5);
    for (const res of results) {
      expect(res.ok, `${res.file}: ${res.errors.join('; ')}`).toBe(true);
    }
  });
});

describe('imageToPdf — multi-image conversion, sizing, margins & rotation', () => {
  it('computes exact centered geometry across 0/90/180/270 clockwise rotations and page presets', () => {
    const a4 = computePageAndImagePlacement(1000, 500, 0, { pageSize: 'a4', marginPt: 18 });
    expect(a4.pageWidthPt).toBeCloseTo(595.28, 2);
    expect(a4.pageHeightPt).toBeCloseTo(841.89, 2);
    expect(a4.pdfRotateDeg).toBe(0);
    expect(a4.drawWidth).toBeCloseTo(559.28, 1);
    expect(a4.drawHeight).toBeCloseTo(279.64, 1);

    const rot90 = computePageAndImagePlacement(1000, 500, 90, { pageSize: 'letter', marginPt: 36 });
    expect(rot90.pageWidthPt).toBe(612);
    expect(rot90.pageHeightPt).toBe(792);
    expect(rot90.pdfRotateDeg).toBe(270);
    // 1000x500 rotated 90 deg becomes tall (500 wide x 1000 tall visual aspect)
    // Inside 540x720 available box, visual height fills 720 and visual width is 360
    expect(rot90.drawWidth).toBeCloseTo(720, 1);
    expect(rot90.drawHeight).toBeCloseTo(360, 1);
    expect(rot90.drawX).toBeCloseTo((612 - 360) / 2, 1);
    expect(rot90.drawY).toBeCloseTo((792 - 720) / 2 + 720, 1);

    const rot180 = computePageAndImagePlacement(400, 200, 180, { pageSize: 'fit', marginPt: 0 });
    expect(rot180.pdfRotateDeg).toBe(180);
    expect(rot180.drawX).toBeCloseTo(rot180.pageWidthPt, 1);
    expect(rot180.drawY).toBeCloseTo(rot180.pageHeightPt, 1);

    const rot270 = computePageAndImagePlacement(400, 200, 270, {
      pageSize: 'a4-landscape',
      marginPt: 20
    });
    expect(rot270.pageWidthPt).toBeCloseTo(841.89, 2);
    expect(rot270.pageHeightPt).toBeCloseTo(595.28, 2);
    expect(rot270.pdfRotateDeg).toBe(90);
  });

  it('builds a valid multi-page PDF from multiple images with mixed rotations', async () => {
    const pngBytes = createMinimalSampleLogoPng();
    const previewDataUrl = bytesToDataUrl(pngBytes, 'image/png');
    const inputs: ImagePageInput[] = [
      {
        id: 'i-1',
        name: 'front-scan.png',
        bytes: pngBytes,
        mimeType: 'image/png',
        previewDataUrl,
        widthPx: 64,
        heightPx: 64,
        rotation: 0
      },
      {
        id: 'i-2',
        name: 'receipt-rotated.png',
        bytes: pngBytes,
        mimeType: 'image/png',
        previewDataUrl,
        widthPx: 64,
        heightPx: 64,
        rotation: 90
      },
      {
        id: 'i-3',
        name: 'back-scan.png',
        bytes: pngBytes,
        mimeType: 'image/png',
        previewDataUrl,
        widthPx: 64,
        heightPx: 64,
        rotation: 270
      }
    ];

    const pdfBytes = await buildPdfFromImages(inputs, { pageSize: 'a4', marginPt: 18 });
    expect(startsWithPdfHeader(pdfBytes)).toBe(true);

    const loaded = await PDFDocument.load(pdfBytes, { updateMetadata: false });
    expect(loaded.getPageCount()).toBe(3);
    expect(loaded.getCreator()).toBe('localpdf');
    expect(loaded.getPage(0).getSize().width).toBeCloseTo(595.28, 1);
    expect(loaded.getPage(1).getSize().height).toBeCloseTo(841.89, 1);
  });

  it('throws cleanly when given zero images', async () => {
    await expect(buildPdfFromImages([], { pageSize: 'a4', marginPt: 0 })).rejects.toThrow(
      /at least one image/i
    );
  });
});

describe('stamps & upgraded signatures — vector, image & coverUnderlying export', () => {
  it('exports vector stamps (double/solid/rounded/filled), custom image stamps, and image signatures cleanly', async () => {
    const sampleBytes = await createSamplePdf();
    const pngBytes = createMinimalSampleLogoPng();
    const previewDataUrl = bytesToDataUrl(pngBytes, 'image/png');

    const sources: SourceDocument[] = [
      { id: 'src-s', name: 'sample.pdf', bytes: sampleBytes, pageCount: 2 }
    ];
    const pagePlan: PagePlanItem[] = [
      { id: 'p-1', sourceDocId: 'src-s', sourcePageIndex: 0, rotationDelta: 0 }
    ];

    const edits: DocumentEdit[] = [
      {
        id: 'st-double',
        kind: 'stamp',
        pagePlanId: 'p-1',
        mode: 'preset',
        text: 'APPROVED',
        subtitle: '2026-12-18',
        style: 'double',
        colorHex: '#15803d',
        rotationDeg: -14,
        opacity: 0.9,
        coverUnderlying: true,
        coverColorHex: '#ffffff',
        pdfX: 360,
        pdfY: 640,
        pdfWidth: 172,
        pdfHeight: 62
      },
      {
        id: 'st-rounded',
        kind: 'stamp',
        pagePlanId: 'p-1',
        mode: 'preset',
        text: 'VERIFIED',
        style: 'rounded',
        colorHex: '#1d4ed8',
        rotationDeg: 8,
        opacity: 0.85,
        coverUnderlying: false,
        coverColorHex: '#ffffff',
        pdfX: 120,
        pdfY: 540,
        pdfWidth: 160,
        pdfHeight: 54
      },
      {
        id: 'st-filled',
        kind: 'stamp',
        pagePlanId: 'p-1',
        mode: 'preset',
        text: 'URGENT',
        subtitle: 'PAY TODAY',
        style: 'filled',
        colorHex: '#c2410c',
        rotationDeg: 0,
        opacity: 0.95,
        coverUnderlying: false,
        coverColorHex: '#ffffff',
        pdfX: 120,
        pdfY: 460,
        pdfWidth: 150,
        pdfHeight: 54
      },
      {
        id: 'st-image',
        kind: 'stamp',
        pagePlanId: 'p-1',
        mode: 'image',
        text: 'company-seal.png',
        style: 'solid',
        colorHex: '#18181b',
        rotationDeg: -10,
        opacity: 0.88,
        coverUnderlying: true,
        coverColorHex: '#ffffff',
        imageName: 'company-seal.png',
        bytes: pngBytes,
        mimeType: 'image/png',
        previewDataUrl,
        pdfX: 380,
        pdfY: 460,
        pdfWidth: 88,
        pdfHeight: 88
      },
      {
        id: 'sig-img',
        kind: 'signature',
        pagePlanId: 'p-1',
        mode: 'image',
        pngBytes,
        mimeType: 'image/png',
        imageName: 'scanned-sig.png',
        previewDataUrl,
        fontFamily: 'times',
        fontSizePt: 22,
        inkHex: '#18181b',
        opacity: 0.92,
        coverUnderlying: true,
        coverColorHex: '#ffffff',
        pdfX: 54,
        pdfY: 110,
        pdfWidth: 160,
        pdfHeight: 48,
        showBaseline: true
      }
    ];

    const outBytes = await applyEditsAndExport(sources, pagePlan, edits);
    expect(startsWithPdfHeader(outBytes)).toBe(true);
    expect(outBytes.byteLength).toBeGreaterThan(sampleBytes.byteLength * 0.5);

    const reloaded = await PDFDocument.load(outBytes, { updateMetadata: false });
    expect(reloaded.getPageCount()).toBe(1);
  });
});

describe('documentEnhancer — HD print graphics, paper clean, ink depth & color preservation', () => {
  it('lifts dull off-white scan paper to pure white, deepens faded gray text, and preserves vibrant colored logos', () => {
    const w = 12;
    const h = 12;
    const data = new Uint8ClampedArray(w * h * 4);

    // Fill entire scan with dull yellowish-gray paper (#e5e3dc = 229, 227, 220)
    for (let i = 0; i < w * h; i += 1) {
      data[i * 4] = 229;
      data[i * 4 + 1] = 227;
      data[i * 4 + 2] = 220;
      data[i * 4 + 3] = 255;
    }

    // Paint dull gray scanned text pixel at (3,3) (#585858 = 88, 88, 88)
    const textIdx = (3 * w + 3) * 4;
    data[textIdx] = 88;
    data[textIdx + 1] = 88;
    data[textIdx + 2] = 88;

    // Paint colored blue college crest pixel at (8,8) (#2b6cb0 = 43, 108, 176)
    const logoIdx = (8 * w + 8) * 4;
    data[logoIdx] = 43;
    data[logoIdx + 1] = 108;
    data[logoIdx + 2] = 176;

    const settings = createEnhanceSettings('crisp-document');
    expect(isEnhancementActive(settings)).toBe(true);
    enhanceImageDataPixels(data, w, h, settings);

    // Corner paper background lifted cleanly to pure crisp white
    expect(data[0]).toBeGreaterThanOrEqual(250);
    expect(data[1]).toBeGreaterThanOrEqual(250);
    expect(data[2]).toBeGreaterThanOrEqual(250);

    // Faded gray text deepened dramatically toward crisp print black
    expect(data[textIdx]).toBeLessThan(35);
    expect(data[textIdx + 1]).toBeLessThan(35);
    expect(data[textIdx + 2]).toBeLessThan(35);

    // Colored blue logo preserved (blue channel remains strongly dominant over red)
    expect(data[logoIdx + 2]).toBeGreaterThan(data[logoIdx] + 70);
  });

  it('leaves original preset pixels completely untouched', () => {
    const raw = new Uint8ClampedArray([220, 218, 210, 255, 90, 90, 90, 255, 220, 218, 210, 255, 90, 90, 90, 255]);
    const copy = raw.slice();
    const orig = createEnhanceSettings('original');
    expect(isEnhancementActive(orig)).toBe(false);
    enhanceImageDataPixels(raw, 2, 2, orig);
    expect(Array.from(raw)).toEqual(Array.from(copy));
  });
});

describe('ocrEngine & crisp ink enrichment — multi-column vouchers & bold detection', () => {
  it('separates 3-column voucher fields and isolates form labels from editable placeholders', () => {
    const phrases = groupOcrWordsIntoPhrases([
      // Column 1
      { text: 'Student', confidence: 94, x0: 40, y0: 100, x1: 110, y1: 120 },
      { text: 'Name:-', confidence: 92, x0: 116, y0: 100, x1: 180, y1: 120 },
      { text: '«Name»', confidence: 90, x0: 192, y0: 100, x1: 270, y1: 120 },
      // Column 2 (wide gap across column divider)
      { text: 'Student', confidence: 94, x0: 440, y0: 100, x1: 510, y1: 120 },
      { text: 'Name:-', confidence: 91, x0: 516, y0: 100, x1: 580, y1: 120 },
      { text: '«Name»', confidence: 90, x0: 592, y0: 100, x1: 670, y1: 120 },
      // Low-confidence stray border speck should be discarded
      { text: '|', confidence: 12, x0: 350, y0: 100, x1: 353, y1: 120 }
    ]);

    expect(phrases.map((p) => p.text)).toEqual([
      'Student Name:-',
      '«Name»',
      'Student Name:-',
      '«Name»'
    ]);
  });

  it('enriches dull scanned dark-gray ink to crisp print black while preserving colors and estimates bold density', () => {
    expect(enrichCrispInkHex('#424242', '#ffffff')).toBe('#000000');
    expect(enrichCrispInkHex('#646464', '#ffffff')).toBe('#161616');
    // Colored blue ink stays blue (deepened slightly, not desaturated to black)
    const blue = enrichCrispInkHex('#2563eb', '#ffffff');
    expect(parseInt(blue.slice(5, 7), 16)).toBeGreaterThan(parseInt(blue.slice(1, 3), 16) + 80);

    // Bold vs regular pixel fill ratio
    const w = 20;
    const h = 10;
    const boldBuf = new Uint8ClampedArray(w * h * 4).fill(255);
    for (let y = 1; y < 9; y += 1) {
      for (let x = 2; x < 14; x += 1) {
        const idx = (y * w + x) * 4;
        boldBuf[idx] = 10;
        boldBuf[idx + 1] = 10;
        boldBuf[idx + 2] = 10;
      }
    }
    expect(estimateBoldFromPixels(boldBuf, w, h, { x: 0, y: 0, width: w, height: h }, '#ffffff')).toBe(true);

    const lightBuf = new Uint8ClampedArray(w * h * 4).fill(255);
    for (let y = 2; y < 8; y += 1) {
      const idx = (y * w + 5) * 4;
      lightBuf[idx] = 10;
      lightBuf[idx + 1] = 10;
      lightBuf[idx + 2] = 10;
    }
    expect(estimateBoldFromPixels(lightBuf, w, h, { x: 0, y: 0, width: w, height: h }, '#ffffff')).toBe(false);
  });

  it('bakes enhanced lossless PNG pages during applyEditsAndExport with vector text overlays cleanly on top', async () => {
    const sampleBytes = await createSamplePdf();
    const enhancedBg = createMinimalSampleLogoPng();
    const sources: SourceDocument[] = [{ id: 'src-hd', name: 'scan.pdf', bytes: sampleBytes, pageCount: 2 }];
    const pagePlan: PagePlanItem[] = [{ id: 'p-hd', sourceDocId: 'src-hd', sourcePageIndex: 0, rotationDelta: 0 }];
    const edits: DocumentEdit[] = [
      {
        id: 'rep-hd',
        kind: 'replace-text',
        pagePlanId: 'p-hd',
        originalText: '«Name»',
        text: 'Jordan Ellis',
        patchRect: { x: 100, y: 600, width: 110, height: 14 },
        pdfX: 100,
        baselineY: 603,
        fontFamily: 'times',
        bold: true,
        italic: false,
        fontSizePt: 11,
        colorHex: '#000000',
        backgroundHex: '#ffffff',
        paddingPt: 1.5,
        coverOriginal: true,
        detectedFontLabel: 'OCR · Times Bold · 11pt'
      }
    ];

    let renderedCallbackCalled = false;
    const outBytes = await applyEditsAndExport(sources, pagePlan, edits, {
      pageEnhancements: { 'p-hd': createEnhanceSettings('crisp-document') },
      renderEnhancedPagePng: async () => {
        renderedCallbackCalled = true;
        return { pngBytes: enhancedBg, widthPt: 595.28, heightPt: 841.89 };
      }
    });

    expect(renderedCallbackCalled).toBe(true);
    expect(startsWithPdfHeader(outBytes)).toBe(true);
    const reloaded = await PDFDocument.load(outBytes, { updateMetadata: false });
    expect(reloaded.getPageCount()).toBe(1);
    expect(reloaded.getPage(0).getSize().width).toBeCloseTo(595.28, 1);
  });
});

describe('cleanPdfBuilder — custom dimensions, logo placement, templates & styled vector typography', () => {
  it('converts mm/in/px/pt accurately and respects portrait/landscape orientation', () => {
    expect(unitToPoints(210, 'mm')).toBeCloseTo(595.28, 1);
    expect(unitToPoints(8.5, 'in')).toBeCloseTo(612, 2);
    expect(unitToPoints(400, 'px')).toBeCloseTo(300, 2);

    const a4Land = resolveCleanPageDimensions({
      pagePreset: 'a4',
      customWidth: 210,
      customHeight: 297,
      customUnit: 'mm',
      orientation: 'landscape'
    });
    expect(a4Land.widthPt).toBeCloseTo(841.89, 1);
    expect(a4Land.heightPt).toBeCloseTo(595.28, 1);

    const customMm = resolveCleanPageDimensions({
      pagePreset: 'custom',
      customWidth: 150,
      customHeight: 100,
      customUnit: 'mm',
      orientation: 'landscape'
    });
    expect(customMm.widthPt).toBeCloseTo(425.2, 1);
    expect(customMm.heightPt).toBeCloseTo(283.46, 1);
  });

  it('builds a clean multi-page custom-sized vector PDF with logo, frame, and styled font options (underline, uppercase, tracking, center align)', async () => {
    const logoPng = createMinimalSampleLogoPng();
    const preset = FONT_STYLE_PRESETS['executive-caps'];

    const cfg: CleanPdfConfig = {
      pagePreset: 'custom',
      customWidth: 200,
      customHeight: 250,
      customUnit: 'mm',
      orientation: 'portrait',
      pageCount: 2,
      marginPt: 36,
      backgroundHex: '#fcfaf5',
      borderStyle: 'double',
      accentHex: '#1e3a8a',
      template: 'certificate',
      fontFamily: preset.family,
      titleBold: true,
      titleItalic: false,
      titleUnderline: true,
      titleUppercase: true,
      letterSpacingPt: 1.5,
      titleSizePt: 24,
      bodySizePt: 12,
      inkHex: '#000000',
      titleAlign: 'center',
      titleText: 'Certificate of Excellence',
      subtitleText: 'Awarded to Jordan Ellis',
      bodyText: 'For building clean local browser tools.',
      footerText: 'Official Seal · 2026',
      logo: {
        name: 'brand-mark.png',
        bytes: logoPng,
        mimeType: 'image/png',
        previewDataUrl: bytesToDataUrl(logoPng, 'image/png'),
        aspectRatio: 1
      },
      logoPosition: 'center',
      logoWidthPt: 60
    };

    const built = await buildCleanPdfBaseAndEdits(cfg);
    expect(built.pageCount).toBe(2);
    expect(built.widthPt).toBeCloseTo(566.93, 1);
    expect(built.heightPt).toBeCloseTo(708.66, 1);

    const edits = built.createEditsForPage('page-1');
    expect(edits.some((e) => e.kind === 'image')).toBe(true);
    const titleEdit = edits.find((e) => e.kind === 'add-text' && e.text.includes('Certificate'));
    expect(titleEdit).toBeDefined();
    if (titleEdit && titleEdit.kind === 'add-text') {
      expect(titleEdit.underline).toBe(true);
      expect(titleEdit.uppercase).toBe(true);
      expect(titleEdit.align).toBe('center');
      expect(titleEdit.letterSpacingPt).toBe(1.5);
    }

    const finalBytes = await buildCleanPdfDownloadBytes(cfg);
    expect(startsWithPdfHeader(finalBytes)).toBe(true);
    const loaded = await PDFDocument.load(finalBytes, { updateMetadata: false });
    expect(loaded.getPageCount()).toBe(2);
    expect(loaded.getPage(0).getSize().width).toBeCloseTo(566.93, 1);
    expect(loaded.getPage(0).getSize().height).toBeCloseTo(708.66, 1);
  });

  it('clamps extreme/invalid custom dimensions and HD enhancer sliders safely without NaN or crashes', () => {
    const clampedMin = resolveCleanPageDimensions({
      pagePreset: 'custom',
      customWidth: -50,
      customHeight: Number.NaN,
      customUnit: 'mm',
      orientation: 'portrait'
    });
    expect(clampedMin.widthPt).toBeGreaterThanOrEqual(72);
    expect(clampedMin.heightPt).toBeGreaterThanOrEqual(72);

    const clampedMax = resolveCleanPageDimensions({
      pagePreset: 'custom',
      customWidth: 99999,
      customHeight: 99999,
      customUnit: 'mm',
      orientation: 'landscape'
    });
    expect(clampedMax.widthPt).toBeLessThanOrEqual(2880);
    expect(clampedMax.heightPt).toBeLessThanOrEqual(2880);

    // Extreme 100% HD enhancement on tiny 3x3 buffer produces strictly valid 0..255 bytes
    const tiny = new Uint8ClampedArray(3 * 3 * 4).fill(128);
    tiny[0] = 240;
    tiny[1] = 238;
    tiny[2] = 230;
    tiny[16] = 40;
    tiny[17] = 95;
    tiny[18] = 210;
    enhanceImageDataPixels(tiny, 3, 3, {
      preset: 'ultra-print',
      sharpness: 100,
      inkDepth: 100,
      paperClean: 100,
      vibrance: 100,
      upscale2x: true
    });
    for (let i = 0; i < tiny.length; i += 1) {
      expect(Number.isFinite(tiny[i])).toBe(true);
      expect(tiny[i]).toBeGreaterThanOrEqual(0);
      expect(tiny[i]).toBeLessThanOrEqual(255);
    }
  });
});

describe('invoicePdfBuilder — hardened GST/VAT math, rounding, multi-page vector pagination & templates', () => {
  const baseDraft: InvoiceDraft = {
    docType: 'invoice',
    template: 'swiss-minimal',
    pageFormat: 'a4',
    currencyCode: 'PKR',
    accentHex: '#0f172a',
    invoiceNumber: 'INV-2026-108',
    issueDate: '2026-12-22',
    dueDate: '2027-01-05',
    businessName: 'Studio Labs',
    businessTagline: 'Engineering & Consulting',
    businessTaxId: 'NTN: 42100-112233-9',
    businessAddress: 'Floor 4, Business Avenue',
    businessContact: 'billing@studio.example',
    clientName: 'Jordan Ellis',
    clientCompany: 'Acme Global',
    clientTaxId: 'VAT-9910',
    clientAddress: '100 Main Road',
    clientEmail: 'ap@acme.example',
    items: [
      { id: '1', description: 'Item A', quantity: 3, unitPrice: 19.99, taxPct: 17 },
      { id: '2', description: 'Item B', quantity: 1, unitPrice: 0.1, taxPct: 5 },
      { id: '3', description: 'Item C', quantity: 1, unitPrice: 0.2, taxPct: 0 }
    ],
    taxMode: 'split-gst',
    taxLabel: 'GST',
    taxRatePct: 17.5,
    discountMode: 'percent',
    discountValue: 10,
    shippingFee: 12.5,
    amountPaid: 20,
    statusStamp: 'PAID',
    paymentDetails: 'IBAN PK00TEST123456',
    notes: 'Net 14 days — thank you!',
    showAmountInWords: true,
    logo: null
  };

  it('computes exact floating-point safe totals, odd-cent CGST+SGST split, clamps negative/overpayment edges, and formats words', () => {
    // 3*19.99 + 0.1 + 0.2 = 59.97 + 0.30 = 60.27
    const t = calculateInvoiceTotals(baseDraft);
    expect(t.subtotal).toBe(60.27);
    expect(t.discountAmount).toBe(6.03);
    expect(t.taxableSubtotal).toBe(54.24);
    expect(t.taxAmount).toBe(9.49);
    // Split CGST + SGST must ALWAYS equal exact taxAmount with zero cent drift
    expect(Number((t.cgstAmount + t.sgstAmount).toFixed(2))).toBe(t.taxAmount);
    expect(t.grandTotal).toBe(76.23);
    expect(t.balanceDue).toBe(56.23);

    // Per-item mixed tax mode with proportional flat discount
    const perItem = calculateInvoiceTotals({
      ...baseDraft,
      taxMode: 'per-item',
      discountMode: 'fixed',
      discountValue: 10,
      shippingFee: 0,
      amountPaid: 99999 // overpayment must clamp balanceDue to 0, never negative
    });
    expect(perItem.balanceDue).toBe(0);
    expect(perItem.taxAmount).toBeGreaterThan(0);

    // Extreme negative / >100% discount inputs stay safely clamped
    const clamped = calculateInvoiceTotals({
      items: [{ id: 'neg', description: 'Bad', quantity: -5, unitPrice: -100, taxPct: -10 }],
      taxMode: 'single',
      taxRatePct: -5,
      discountMode: 'percent',
      discountValue: 250,
      shippingFee: -20,
      amountPaid: -10
    });
    expect(clamped.subtotal).toBe(0);
    expect(clamped.grandTotal).toBe(0);
    expect(clamped.balanceDue).toBe(0);

    expect(amountToWords(1250450.75, 'USD')).toBe(
      'USD One Million Two Hundred Fifty Thousand Four Hundred Fifty and Seventy Five/100 Only'
    );
    expect(formatMoney(45000, 'PKR', true)).toBe('Rs 45,000.00');
  });

  it('builds valid vector PDFs across all 4 templates (including logos, special Unicode sanitization, and 22-item auto-pagination)', async () => {
    const logoPng = createMinimalSampleLogoPng();
    const logo = {
      name: 'emblem.png',
      bytes: logoPng,
      mimeType: 'image/png' as const,
      previewDataUrl: bytesToDataUrl(logoPng, 'image/png'),
      aspectRatio: 1
    };

    for (const template of ['swiss-minimal', 'executive-editorial', 'modern-agency', 'retail-gst'] as const) {
      const pdfBytes = await buildInvoicePdfBytes({
        ...baseDraft,
        template,
        logo,
        notes: 'Special chars test — €100 → Paid ✓'
      });
      expect(startsWithPdfHeader(pdfBytes)).toBe(true);
      const reloaded = await PDFDocument.load(pdfBytes, { updateMetadata: false });
      expect(reloaded.getPageCount()).toBe(1);
    }

    // 22 line items must auto-paginate cleanly onto 2+ pages without dropping rows
    const manyItems = Array.from({ length: 22 }, (_, i) => ({
      id: `m-${i}`,
      description: `Enterprise Service Milestone #${i + 1} — Full Architecture & QA`,
      quantity: i + 1,
      unitPrice: 125.5,
      taxPct: 10
    }));
    const multiPageBytes = await buildInvoicePdfBytes({
      ...baseDraft,
      docType: 'quotation',
      pageFormat: 'letter',
      taxMode: 'per-item',
      items: manyItems,
      statusStamp: 'QUOTE'
    });
    const multiDoc = await PDFDocument.load(multiPageBytes, { updateMetadata: false });
    expect(multiDoc.getPageCount()).toBeGreaterThanOrEqual(2);
    expect(multiDoc.getPage(0).getSize().width).toBe(612);
  });
});

describe('fontStyleBrain — visual old/new font, ink color, italic & paper blend analyzer', () => {
  function makeCanvasBuf(w: number, h: number, bg: [number, number, number]): Uint8ClampedArray {
    const d = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i += 1) {
      d[i * 4] = bg[0];
      d[i * 4 + 1] = bg[1];
      d[i * 4 + 2] = bg[2];
      d[i * 4 + 3] = 255;
    }
    return d;
  }

  function fillBox(
    d: Uint8ClampedArray,
    w: number,
    x0: number,
    y0: number,
    bw: number,
    bh: number,
    col: [number, number, number]
  ) {
    for (let y = y0; y < y0 + bh; y += 1) {
      for (let x = x0; x < x0 + bw; x += 1) {
        const idx = (y * w + x) * 4;
        d[idx] = col[0];
        d[idx + 1] = col[1];
        d[idx + 2] = col[2];
        d[idx + 3] = 255;
      }
    }
  }

  it('detects aged/vintage yellowish paper, flared old-style serif glyphs, and preserves exact sepia ink color', () => {
    const w = 140;
    const h = 44;
    // Aged cream parchment paper (#ede2c8 = 237, 226, 200) with subtle warm paper grain
    const buf = makeCanvasBuf(w, h, [237, 226, 200]);
    for (let i = 0; i < w * h; i += 1) {
      const jitter = ((i * 37) % 15) - 7;
      buf[i * 4] = Math.min(255, Math.max(0, buf[i * 4] + jitter));
      buf[i * 4 + 1] = Math.min(255, Math.max(0, buf[i * 4 + 1] + jitter));
      buf[i * 4 + 2] = Math.min(255, Math.max(0, buf[i * 4 + 2] + jitter));
    }

    // Draw flared serif "I" / "H" stems with wide top & bottom serif brackets in faded sepia ink (#4a3b2c)
    const sepia: [number, number, number] = [74, 59, 44];
    for (let gx = 16; gx <= 112; gx += 18) {
      fillBox(buf, w, gx, 10, 10, 3, sepia); // top serif bracket
      fillBox(buf, w, gx + 4, 13, 2, 18, sepia); // thin vertical stem
      fillBox(buf, w, gx, 31, 10, 3, sepia); // bottom serif foot
    }

    const analysis = inspectTextStyleFromPixels(buf, w, h, { x: 10, y: 8, width: 120, height: 28 }, {
      textHint: 'Certificate of Heritage'
    });

    expect(analysis.isAgedPaper).toBe(true);
    expect(analysis.era).toBe('vintage');
    expect(['garamond', 'times', 'georgia', 'baskerville', 'typewriter']).toContain(analysis.recommendedFont);
    expect(analysis.bgPatchMode).toBe('smart-blend');
    // Exact sepia ink preserved (warm brown, NOT artificially crushed to #000000)
    const r = parseInt(analysis.exactInkHex.slice(1, 3), 16);
    const b = parseInt(analysis.exactInkHex.slice(5, 7), 16);
    expect(r).toBeGreaterThan(b + 15);
  });

  it('detects clean modern sans-serif, colored brand ink, and vertical gradient backgrounds', () => {
    const w = 120;
    const h = 44;
    const buf = new Uint8ClampedArray(w * h * 4);
    // Smooth blue-tinted vertical gradient background (#dbeafe -> #eff6ff)
    for (let y = 0; y < h; y += 1) {
      const t = y / (h - 1);
      const r = Math.round(210 + t * 35);
      const g = Math.round(226 + t * 24);
      const b = Math.round(252);
      for (let x = 0; x < w; x += 1) {
        const idx = (y * w + x) * 4;
        buf[idx] = r;
        buf[idx + 1] = g;
        buf[idx + 2] = b;
        buf[idx + 3] = 255;
      }
    }

    // Draw clean uniform proportional sans-serif stems (varying glyph widths, zero serif flares) in deep crimson (#b91c1c)
    const crimson: [number, number, number] = [185, 28, 28];
    const glyphWidths = [3, 9, 6, 3, 8, 5];
    let cursorX = 16;
    for (const gw of glyphWidths) {
      fillBox(buf, w, cursorX, 11, gw, 22, crimson);
      cursorX += gw + 7;
    }

    const analysis = inspectTextStyleFromPixels(buf, w, h, { x: 10, y: 10, width: 100, height: 24 });
    expect(analysis.bgPatchMode).toBe('gradient');
    expect(analysis.isAgedPaper).toBe(false);
    expect(analysis.exactInkHex).toBe('#b91c1c');
    expect(['inter', 'helvetica', 'montserrat', 'oswald']).toContain(analysis.recommendedFont);
  });

  it('maps all 12 extended fonts cleanly to CSS stacks, standard PDF fallbacks, and styled patch detection', async () => {
    expect(EXTENDED_FONT_CATALOG.length).toBe(12);
    expect(toStandardFontFallback('garamond')).toBe('times');
    expect(toStandardFontFallback('typewriter')).toBe('courier');
    expect(toStandardFontFallback('inter')).toBe('helvetica');

    const css = getResolvedCssFontStyle({
      fontFamily: 'times',
      visualFontFamily: 'garamond',
      bold: true,
      italic: true
    });
    expect(css.fontFamily).toContain('EB Garamond');
    expect(css.fontWeight).toBe(700);
    expect(css.fontStyle).toBe('italic');

    expect(isExtendedFontOrStyledPatch({ visualFontFamily: 'garamond' })).toBe(true);
    expect(isExtendedFontOrStyledPatch({ bgPatchMode: 'smart-blend' })).toBe(true);
    expect(isExtendedFontOrStyledPatch({ visualFontFamily: 'helvetica', bgPatchMode: 'solid' })).toBe(false);

    // Verify pdfEditor invokes renderStyledTextPatchPng callback cleanly for extended fonts
    const sampleBytes = await createSamplePdf();
    const pngBytes = createMinimalSampleLogoPng();
    let patchCallbackCalled = false;
    const out = await applyEditsAndExport(
      [{ id: 's1', name: 'sample.pdf', bytes: sampleBytes, pageCount: 2 }],
      [{ id: 'p1', sourceDocId: 's1', sourcePageIndex: 0, rotationDelta: 0 }],
      [
        {
          id: 'rep-vintage',
          kind: 'replace-text',
          pagePlanId: 'p1',
          originalText: 'Old Title',
          text: 'New Antique Title',
          patchRect: { x: 60, y: 680, width: 140, height: 18 },
          pdfX: 60,
          baselineY: 684,
          fontFamily: 'times',
          visualFontFamily: 'garamond',
          bold: false,
          italic: false,
          fontSizePt: 15,
          colorHex: '#4a3b2c',
          backgroundHex: '#ede2c8',
          bgPatchMode: 'smart-blend',
          paddingPt: 2,
          coverOriginal: true,
          detectedFontLabel: 'Brain · EB Garamond (89%)'
        }
      ],
      {
        renderStyledTextPatchPng: async () => {
          patchCallbackCalled = true;
          return { pngBytes, pdfX: 58, pdfY: 678, pdfWidth: 144, pdfHeight: 22 };
        }
      }
    );
    expect(patchCallbackCalled).toBe(true);
    expect(startsWithPdfHeader(out)).toBe(true);
  });
});
