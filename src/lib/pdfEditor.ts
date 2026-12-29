import {
  PDFDocument,
  PDFFont,
  StandardFonts,
  degrees,
  rgb
} from 'pdf-lib';
import { isEnhancementActive } from './documentEnhancer';
import { getStandardFontKey, hexToRgb01 } from './fontMatcher';
import { isExtendedFontOrStyledPatch } from './fontStyleBrain';
import type {
  AddTextEdit,
  DocumentEdit,
  PageEnhanceSettings,
  PagePlanItem,
  PdfRect,
  ReplaceTextEdit,
  SourceDocument,
  StandardFontFamily,
  StandardFontKey,
  ViewportRect
} from './types';

export interface PdfExportOptions {
  pageEnhancements?: Record<string, PageEnhanceSettings>;
  renderEnhancedPagePng?: (
    planItem: PagePlanItem,
    settings: PageEnhanceSettings
  ) => Promise<{ pngBytes: Uint8Array; widthPt: number; heightPt: number } | null>;
  renderStyledTextPatchPng?: (
    edit: ReplaceTextEdit | AddTextEdit
  ) => Promise<{
    pngBytes: Uint8Array;
    pdfX: number;
    pdfY: number;
    pdfWidth: number;
    pdfHeight: number;
  } | null>;
}

const STANDARD_FONT_ENUM_MAP: Record<StandardFontKey, StandardFonts> = {
  Helvetica: StandardFonts.Helvetica,
  HelveticaBold: StandardFonts.HelveticaBold,
  HelveticaOblique: StandardFonts.HelveticaOblique,
  HelveticaBoldOblique: StandardFonts.HelveticaBoldOblique,
  TimesRoman: StandardFonts.TimesRoman,
  TimesRomanBold: StandardFonts.TimesRomanBold,
  TimesRomanItalic: StandardFonts.TimesRomanItalic,
  TimesRomanBoldItalic: StandardFonts.TimesRomanBoldItalic,
  Courier: StandardFonts.Courier,
  CourierBold: StandardFonts.CourierBold,
  CourierOblique: StandardFonts.CourierOblique,
  CourierBoldOblique: StandardFonts.CourierBoldOblique
};

/**
 * Converts a PDF user-space rectangle (bottom-left origin) into browser
 * viewport CSS pixels (top-left origin).
 */
export function pdfRectToViewportRect(
  rect: PdfRect,
  pageHeightPt: number,
  scale: number
): ViewportRect {
  return {
    x: rect.x * scale,
    y: (pageHeightPt - rect.y - rect.height) * scale,
    width: rect.width * scale,
    height: rect.height * scale
  };
}

/**
 * Converts a browser viewport rectangle (top-left origin) into PDF user-space
 * coordinates (bottom-left origin).
 */
export function viewportRectToPdfRect(
  rect: ViewportRect,
  pageHeightPt: number,
  scale: number
): PdfRect {
  const safeScale = scale > 0 ? scale : 1;
  const pdfHeight = rect.height / safeScale;
  return {
    x: rect.x / safeScale,
    y: pageHeightPt - rect.y / safeScale - pdfHeight,
    width: rect.width / safeScale,
    height: pdfHeight
  };
}

/**
 * Converts a viewport click point into a PDF user-space coordinate.
 */
export function viewportPointToPdfPoint(
  vpX: number,
  vpY: number,
  pageHeightPt: number,
  scale: number
): { pdfX: number; pdfY: number } {
  const safeScale = scale > 0 ? scale : 1;
  return {
    pdfX: vpX / safeScale,
    pdfY: pageHeightPt - vpY / safeScale
  };
}

/**
 * Ensures text passed to PDF StandardFonts (WinAnsi encoding) never crashes
 * export on unsupported Unicode codepoints while preserving all WinAnsi glyphs.
 */
export function sanitizeForWinAnsi(input: string): string {
  const replacements: Record<string, string> = {
    '\u00A0': ' ',
    '\u2002': ' ',
    '\u2003': ' ',
    '\u2009': ' ',
    '\u2010': '-',
    '\u2011': '-',
    '\u2012': '-',
    '\u2015': '—',
    '\u2192': '->',
    '\u2190': '<-',
    '\u2212': '-',
    '\u2713': 'x',
    '\u2714': 'x'
  };

  let out = '';
  for (const ch of input) {
    if (ch in replacements) {
      out += replacements[ch];
      continue;
    }
    const code = ch.charCodeAt(0);
    // Printable ASCII, newline, tab, Latin-1 supplement, and common WinAnsi CP1252 glyphs
    const isWinAnsiSafe =
      ch === '\n' ||
      ch === '\r' ||
      ch === '\t' ||
      (code >= 0x20 && code <= 0x7e) ||
      (code >= 0xa0 && code <= 0xff) ||
      code === 0x2013 || // en-dash
      code === 0x2014 || // em-dash
      code === 0x2018 || // left single quote
      code === 0x2019 || // right single quote
      code === 0x201c || // left double quote
      code === 0x201d || // right double quote
      code === 0x2022 || // bullet
      code === 0x2026 || // ellipsis
      code === 0x20ac || // euro
      code === 0x2122; // trademark

    out += isWinAnsiSafe ? ch : '?';
  }
  return out;
}

export function detectImageFormat(bytes: Uint8Array, fallbackMime: 'image/png' | 'image/jpeg'): 'png' | 'jpeg' {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpeg';
  }
  return fallbackMime === 'image/png' ? 'png' : 'jpeg';
}

export function computeReplacePatchRect(edit: {
  patchRect: PdfRect;
  baselineY: number;
  fontSizePt: number;
  paddingPt: number;
}): PdfRect {
  const pad = Math.max(0, edit.paddingPt);
  // Keep vertical padding compact so cover rectangles never bleed into adjacent table rows
  const vPad = Math.min(pad * 0.35, edit.fontSizePt * 0.12);
  const bottom = Math.min(edit.patchRect.y, edit.baselineY - edit.fontSizePt * 0.24) - vPad;
  const top =
    Math.max(edit.patchRect.y + edit.patchRect.height, edit.baselineY + edit.fontSizePt * 0.92) +
    vPad;
  return {
    x: edit.patchRect.x - pad,
    y: bottom,
    width: edit.patchRect.width + pad * 2,
    height: Math.max(edit.fontSizePt * 1.12, top - bottom)
  };
}

function toPdfRgb(hex: string) {
  const { r, g, b } = hexToRgb01(hex);
  return rgb(r, g, b);
}

function measureTrackedTextWidth(
  font: PDFFont,
  text: string,
  size: number,
  letterSpacingPt: number
): number {
  if (!text) return 0;
  const baseW = font.widthOfTextAtSize(text, size);
  if (!letterSpacingPt || text.length <= 1) return baseW;
  return baseW + letterSpacingPt * (text.length - 1);
}

function drawStyledLine(
  page: ReturnType<PDFDocument['addPage']>,
  line: string,
  opts: {
    x: number;
    y: number;
    size: number;
    font: PDFFont;
    colorHex: string;
    opacity?: number;
    align?: 'left' | 'center' | 'right';
    underline?: boolean;
    letterSpacingPt?: number;
  }
) {
  if (line.length === 0) return;
  const tracking = Math.max(0, opts.letterSpacingPt ?? 0);
  const lineW = measureTrackedTextWidth(opts.font, line, opts.size, tracking);
  let startX = opts.x;
  if (opts.align === 'center') {
    startX = opts.x - lineW / 2;
  } else if (opts.align === 'right') {
    startX = opts.x - lineW;
  }
  const color = toPdfRgb(opts.colorHex);
  const opacity = opts.opacity ?? 1;

  if (tracking <= 0.05) {
    page.drawText(line, {
      x: startX,
      y: opts.y,
      size: opts.size,
      font: opts.font,
      color,
      opacity
    });
  } else {
    let cursorX = startX;
    for (const ch of line) {
      page.drawText(ch, {
        x: cursorX,
        y: opts.y,
        size: opts.size,
        font: opts.font,
        color,
        opacity
      });
      cursorX += opts.font.widthOfTextAtSize(ch, opts.size) + tracking;
    }
  }

  if (opts.underline) {
    const underlineY = opts.y - Math.max(1, opts.size * 0.13);
    page.drawLine({
      start: { x: startX, y: underlineY },
      end: { x: startX + lineW, y: underlineY },
      thickness: Math.max(0.6, opts.size * 0.065),
      color,
      opacity
    });
  }
}

/**
 * Applies all non-destructive edits, page reorganizations, rotations, blank
 * insertions, and multi-PDF merges to produce clean, watermark-free PDF bytes
 * completely inside the browser.
 */
export async function applyEditsAndExport(
  sources: SourceDocument[],
  pagePlan: PagePlanItem[],
  edits: DocumentEdit[],
  exportOptions?: PdfExportOptions
): Promise<Uint8Array> {
  if (pagePlan.length === 0) {
    throw new Error('Cannot export a document with zero pages.');
  }

  const outDoc = await PDFDocument.create({ updateMetadata: false });
  outDoc.setCreator('localpdf');
  outDoc.setProducer('localpdf (client-side browser engine)');
  outDoc.setModificationDate(new Date());

  const sourceCache = new Map<string, PDFDocument>();
  const sourceById = new Map<string, SourceDocument>();
  for (const src of sources) {
    sourceById.set(src.id, src);
  }

  const fontCache = new Map<StandardFontKey, PDFFont>();
  async function getFont(
    family: StandardFontFamily,
    bold: boolean,
    italic: boolean
  ): Promise<PDFFont> {
    const key = getStandardFontKey(family, bold, italic);
    const cached = fontCache.get(key);
    if (cached) return cached;
    const embedded = await outDoc.embedFont(STANDARD_FONT_ENUM_MAP[key]);
    fontCache.set(key, embedded);
    return embedded;
  }

  // Group edits by target pagePlanItem.id while preserving z-order
  const editsByPage = new Map<string, DocumentEdit[]>();
  for (const edit of edits) {
    const list = editsByPage.get(edit.pagePlanId) ?? [];
    list.push(edit);
    editsByPage.set(edit.pagePlanId, list);
  }

  for (const planItem of pagePlan) {
    let page;
    const enhanceCfg = exportOptions?.pageEnhancements?.[planItem.id];
    let bakedRotationIntoImage = false;

    if (planItem.isBlank) {
      page = outDoc.addPage([planItem.blankWidthPt ?? 612, planItem.blankHeightPt ?? 792]);
    } else if (
      enhanceCfg &&
      isEnhancementActive(enhanceCfg) &&
      exportOptions?.renderEnhancedPagePng
    ) {
      const enhancedRaster = await exportOptions.renderEnhancedPagePng(planItem, enhanceCfg);
      if (enhancedRaster) {
        page = outDoc.addPage([enhancedRaster.widthPt, enhancedRaster.heightPt]);
        const embeddedBg = await outDoc.embedPng(enhancedRaster.pngBytes);
        page.drawImage(embeddedBg, {
          x: 0,
          y: 0,
          width: enhancedRaster.widthPt,
          height: enhancedRaster.heightPt
        });
        bakedRotationIntoImage = true;
      } else {
        let srcPdf = sourceCache.get(planItem.sourceDocId);
        if (!srcPdf) {
          const srcDoc = sourceById.get(planItem.sourceDocId);
          if (!srcDoc) {
            throw new Error(`Missing source PDF for id "${planItem.sourceDocId}".`);
          }
          srcPdf = await PDFDocument.load(srcDoc.bytes, { ignoreEncryption: true });
          sourceCache.set(planItem.sourceDocId, srcPdf);
        }
        const [copied] = await outDoc.copyPages(srcPdf, [planItem.sourcePageIndex]);
        page = outDoc.addPage(copied);
      }
    } else {
      let srcPdf = sourceCache.get(planItem.sourceDocId);
      if (!srcPdf) {
        const srcDoc = sourceById.get(planItem.sourceDocId);
        if (!srcDoc) {
          throw new Error(`Missing source PDF for id "${planItem.sourceDocId}".`);
        }
        srcPdf = await PDFDocument.load(srcDoc.bytes, { ignoreEncryption: true });
        sourceCache.set(planItem.sourceDocId, srcPdf);
      }

      const [copied] = await outDoc.copyPages(srcPdf, [planItem.sourcePageIndex]);
      page = outDoc.addPage(copied);
    }

    if (planItem.rotationDelta !== 0 && !bakedRotationIntoImage) {
      const currentAngle = page.getRotation().angle;
      page.setRotation(degrees((currentAngle + planItem.rotationDelta) % 360));
    }

    const pageEdits = editsByPage.get(planItem.id) ?? [];

    for (const edit of pageEdits) {
      if (edit.kind === 'replace-text') {
        if (
          exportOptions?.renderStyledTextPatchPng &&
          isExtendedFontOrStyledPatch({
            visualFontFamily: edit.visualFontFamily,
            customFontName: edit.customFontName,
            bgPatchMode: edit.bgPatchMode,
            naturalSoftnessPx: edit.naturalSoftnessPx,
            grainAmount: edit.grainAmount,
            inkOpacity: edit.inkOpacity,
            fontWeight: edit.fontWeight
          })
        ) {
          const patchPng = await exportOptions.renderStyledTextPatchPng(edit);
          if (patchPng) {
            const embedded = await outDoc.embedPng(patchPng.pngBytes);
            page.drawImage(embedded, {
              x: patchPng.pdfX,
              y: patchPng.pdfY,
              width: patchPng.pdfWidth,
              height: patchPng.pdfHeight
            });
            continue;
          }
        }

        if (edit.coverOriginal) {
          const patch = computeReplacePatchRect(edit);

          page.drawRectangle({
            x: patch.x,
            y: patch.y,
            width: patch.width,
            height: patch.height,
            color: toPdfRgb(edit.backgroundHex),
            borderWidth: 0
          });
        }

        const rawText = edit.uppercase ? edit.text.toUpperCase() : edit.text;
        const safeText = sanitizeForWinAnsi(rawText);
        if (safeText.length > 0) {
          const font = await getFont(edit.fontFamily, edit.bold, edit.italic);
          const lines = safeText.split(/\r?\n/);
          const lineHeight = edit.fontSizePt * (edit.lineHeight ?? 1.22);
          const anchorX =
            edit.align === 'center'
              ? edit.patchRect.x + edit.patchRect.width / 2
              : edit.align === 'right'
                ? edit.patchRect.x + edit.patchRect.width
                : edit.pdfX;
          lines.forEach((line, idx) => {
            drawStyledLine(page, line, {
              x: anchorX,
              y: edit.baselineY - idx * lineHeight,
              size: edit.fontSizePt,
              font,
              colorHex: edit.colorHex,
              align: edit.align ?? 'left',
              underline: edit.underline,
              letterSpacingPt: edit.letterSpacingPt
            });
          });
        }
      } else if (edit.kind === 'add-text') {
        if (
          exportOptions?.renderStyledTextPatchPng &&
          isExtendedFontOrStyledPatch({
            visualFontFamily: edit.visualFontFamily,
            customFontName: edit.customFontName,
            naturalSoftnessPx: edit.naturalSoftnessPx,
            fontWeight: edit.fontWeight
          })
        ) {
          const patchPng = await exportOptions.renderStyledTextPatchPng(edit);
          if (patchPng) {
            const embedded = await outDoc.embedPng(patchPng.pngBytes);
            page.drawImage(embedded, {
              x: patchPng.pdfX,
              y: patchPng.pdfY,
              width: patchPng.pdfWidth,
              height: patchPng.pdfHeight
            });
            continue;
          }
        }

        const rawText = edit.uppercase ? edit.text.toUpperCase() : edit.text;
        const safeText = sanitizeForWinAnsi(rawText);
        if (safeText.length === 0) continue;

        const font = await getFont(edit.fontFamily, edit.bold, edit.italic);
        const lines = safeText.split(/\r?\n/);
        const lineHeight = edit.fontSizePt * (edit.lineHeight ?? 1.25);
        const tracking = Math.max(0, edit.letterSpacingPt ?? 0);

        if (edit.backgroundHex) {
          const maxLineWidth = lines.reduce(
            (max, l) => Math.max(max, measureTrackedTextWidth(font, l || ' ', edit.fontSizePt, tracking)),
            24
          );
          const totalHeight = lines.length * lineHeight;
          const padX = 5;
          const padY = 4;
          const bgStartX =
            edit.align === 'center'
              ? edit.pdfX - maxLineWidth / 2
              : edit.align === 'right'
                ? edit.pdfX - maxLineWidth
                : edit.pdfX;
          page.drawRectangle({
            x: bgStartX - padX,
            y: edit.pdfY - (lines.length - 1) * lineHeight - edit.fontSizePt * 0.25 - padY,
            width: maxLineWidth + padX * 2,
            height: totalHeight + padY * 2,
            color: toPdfRgb(edit.backgroundHex),
            opacity: edit.opacity
          });
        }

        lines.forEach((line, idx) => {
          drawStyledLine(page, line, {
            x: edit.pdfX,
            y: edit.pdfY - idx * lineHeight,
            size: edit.fontSizePt,
            font,
            colorHex: edit.colorHex,
            opacity: edit.opacity,
            align: edit.align ?? 'left',
            underline: edit.underline,
            letterSpacingPt: tracking
          });
        });
      } else if (edit.kind === 'shape') {
        if (edit.shapeType === 'line') {
          page.drawLine({
            start: { x: edit.pdfX, y: edit.pdfY + edit.pdfHeight / 2 },
            end: { x: edit.pdfX + edit.pdfWidth, y: edit.pdfY + edit.pdfHeight / 2 },
            thickness: Math.max(0.5, edit.strokeWidthPt),
            color: toPdfRgb(edit.strokeHex),
            opacity: edit.opacity
          });
        } else {
          page.drawRectangle({
            x: edit.pdfX,
            y: edit.pdfY,
            width: edit.pdfWidth,
            height: edit.pdfHeight,
            color: toPdfRgb(edit.fillHex),
            borderColor: edit.strokeWidthPt > 0 ? toPdfRgb(edit.strokeHex) : undefined,
            borderWidth: edit.shapeType === 'whiteout' ? 0 : edit.strokeWidthPt,
            opacity: edit.opacity
          });
        }
      } else if (edit.kind === 'image') {
        if (edit.coverUnderlying) {
          page.drawRectangle({
            x: edit.pdfX - 1,
            y: edit.pdfY - 1,
            width: edit.pdfWidth + 2,
            height: edit.pdfHeight + 2,
            color: toPdfRgb(edit.coverColorHex),
            borderWidth: 0
          });
        }

        const fmt = detectImageFormat(edit.bytes, edit.mimeType);
        const embeddedImage =
          fmt === 'png'
            ? await outDoc.embedPng(edit.bytes)
            : await outDoc.embedJpg(edit.bytes);

        page.drawImage(embeddedImage, {
          x: edit.pdfX,
          y: edit.pdfY,
          width: edit.pdfWidth,
          height: edit.pdfHeight,
          opacity: edit.opacity
        });
      } else if (edit.kind === 'stamp') {
        if (edit.coverUnderlying) {
          page.drawRectangle({
            x: edit.pdfX - 1,
            y: edit.pdfY - 1,
            width: edit.pdfWidth + 2,
            height: edit.pdfHeight + 2,
            color: toPdfRgb(edit.coverColorHex || '#ffffff'),
            borderWidth: 0
          });
        }

        const cx = edit.pdfX + edit.pdfWidth / 2;
        const cy = edit.pdfY + edit.pdfHeight / 2;
        const pdfAngleDeg = -(edit.rotationDeg || 0);
        const rad = (pdfAngleDeg * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        const rotPoint = (lx: number, ly: number) => ({
          x: cx + lx * cos - ly * sin,
          y: cy + lx * sin + ly * cos
        });
        const opacity = Math.max(0.1, Math.min(1, edit.opacity ?? 0.9));

        if (edit.mode === 'image' && edit.bytes && edit.bytes.length > 0) {
          const fmt = detectImageFormat(edit.bytes, edit.mimeType ?? 'image/png');
          const embeddedStamp =
            fmt === 'png'
              ? await outDoc.embedPng(edit.bytes)
              : await outDoc.embedJpg(edit.bytes);
          const origin = rotPoint(-edit.pdfWidth / 2, -edit.pdfHeight / 2);
          page.drawImage(embeddedStamp, {
            x: origin.x,
            y: origin.y,
            width: edit.pdfWidth,
            height: edit.pdfHeight,
            rotate: pdfAngleDeg !== 0 ? degrees(pdfAngleDeg) : undefined,
            opacity
          });
        } else {
          const ink = toPdfRgb(edit.colorHex || '#b91c1c');
          const white = rgb(1, 1, 1);
          const w = Math.max(36, edit.pdfWidth);
          const h = Math.max(20, edit.pdfHeight);
          const outerOrigin = rotPoint(-w / 2, -h / 2);

          if (edit.style === 'filled') {
            page.drawRectangle({
              x: outerOrigin.x,
              y: outerOrigin.y,
              width: w,
              height: h,
              color: ink,
              borderColor: ink,
              borderWidth: 1.5,
              rotate: pdfAngleDeg !== 0 ? degrees(pdfAngleDeg) : undefined,
              opacity
            });
          } else {
            page.drawRectangle({
              x: outerOrigin.x,
              y: outerOrigin.y,
              width: w,
              height: h,
              borderColor: ink,
              borderWidth: edit.style === 'double' ? 2.2 : 2.6,
              rotate: pdfAngleDeg !== 0 ? degrees(pdfAngleDeg) : undefined,
              borderOpacity: opacity
            });

            if (edit.style === 'double' && w > 18 && h > 14) {
              const inset = 4;
              const innerOrigin = rotPoint(-(w - inset * 2) / 2, -(h - inset * 2) / 2);
              page.drawRectangle({
                x: innerOrigin.x,
                y: innerOrigin.y,
                width: w - inset * 2,
                height: h - inset * 2,
                borderColor: ink,
                borderWidth: 1,
                rotate: pdfAngleDeg !== 0 ? degrees(pdfAngleDeg) : undefined,
                borderOpacity: opacity
              });
            } else if (edit.style === 'rounded' && w > 24 && h > 18) {
              const ruleHalfW = Math.max(8, w / 2 - 10);
              const ruleY = h / 2 - 6;
              page.drawLine({
                start: rotPoint(-ruleHalfW, ruleY),
                end: rotPoint(ruleHalfW, ruleY),
                thickness: 0.9,
                color: ink,
                opacity
              });
              page.drawLine({
                start: rotPoint(-ruleHalfW, -ruleY),
                end: rotPoint(ruleHalfW, -ruleY),
                thickness: 0.9,
                color: ink,
                opacity
              });
            }
          }

          const boldFont = await getFont('helvetica', true, false);
          const regFont = await getFont('helvetica', false, false);
          const safeMain = sanitizeForWinAnsi((edit.text || 'STAMP').trim().toUpperCase());
          const safeSub = edit.subtitle ? sanitizeForWinAnsi(edit.subtitle.trim()) : '';
          const hasSub = safeSub.length > 0;
          const maxTextW = Math.max(20, w - 20);

          if (safeMain.length > 0) {
            const unitW = Math.max(0.5, boldFont.widthOfTextAtSize(safeMain, 1));
            const mainSize = Math.max(
              7,
              Math.min(40, h * (hasSub ? 0.34 : 0.46), maxTextW / unitW)
            );
            const mainW = boldFont.widthOfTextAtSize(safeMain, mainSize);
            const mainLocalY = hasSub ? h * 0.04 : -mainSize * 0.34;
            const mainOrigin = rotPoint(-mainW / 2, mainLocalY);
            page.drawText(safeMain, {
              x: mainOrigin.x,
              y: mainOrigin.y,
              size: mainSize,
              font: boldFont,
              color: edit.style === 'filled' ? white : ink,
              rotate: pdfAngleDeg !== 0 ? degrees(pdfAngleDeg) : undefined,
              opacity
            });

            if (hasSub) {
              const subUnitW = Math.max(0.5, regFont.widthOfTextAtSize(safeSub, 1));
              const subSize = Math.max(6, Math.min(12, mainSize * 0.48, maxTextW / subUnitW));
              const subW = regFont.widthOfTextAtSize(safeSub, subSize);
              const subLocalY = -h * 0.27;
              const subOrigin = rotPoint(-subW / 2, subLocalY);
              page.drawText(safeSub, {
                x: subOrigin.x,
                y: subOrigin.y,
                size: subSize,
                font: regFont,
                color: edit.style === 'filled' ? white : ink,
                rotate: pdfAngleDeg !== 0 ? degrees(pdfAngleDeg) : undefined,
                opacity: Math.min(1, opacity * 0.92)
              });
            }
          }
        }
      } else if (edit.kind === 'signature') {
        if (edit.coverUnderlying) {
          page.drawRectangle({
            x: edit.pdfX - 1,
            y: edit.pdfY - 1,
            width: edit.pdfWidth + 2,
            height: edit.pdfHeight + 2,
            color: toPdfRgb(edit.coverColorHex || '#ffffff'),
            borderWidth: 0
          });
        }

        const sigOpacity = Math.max(0.1, Math.min(1, edit.opacity ?? 1));

        if ((edit.mode === 'drawn' || edit.mode === 'image') && edit.pngBytes && edit.pngBytes.length > 0) {
          const fmt = detectImageFormat(edit.pngBytes, edit.mimeType ?? 'image/png');
          const embeddedSig =
            fmt === 'png'
              ? await outDoc.embedPng(edit.pngBytes)
              : await outDoc.embedJpg(edit.pngBytes);
          page.drawImage(embeddedSig, {
            x: edit.pdfX,
            y: edit.pdfY,
            width: edit.pdfWidth,
            height: edit.pdfHeight,
            opacity: sigOpacity
          });
        } else if (edit.typedText) {
          const font = await getFont(edit.fontFamily, false, true);
          const safeSig = sanitizeForWinAnsi(edit.typedText);
          page.drawText(safeSig, {
            x: edit.pdfX + 4,
            y: edit.pdfY + edit.pdfHeight * 0.34,
            size: edit.fontSizePt,
            font,
            color: toPdfRgb(edit.inkHex),
            opacity: sigOpacity
          });
        }

        if (edit.showBaseline) {
          page.drawLine({
            start: { x: edit.pdfX, y: edit.pdfY + 6 },
            end: { x: edit.pdfX + edit.pdfWidth, y: edit.pdfY + 6 },
            thickness: 0.75,
            color: toPdfRgb('#71717a'),
            opacity: sigOpacity
          });
        }
      }
    }
  }

  return outDoc.save();
}
