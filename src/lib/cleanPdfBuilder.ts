import { PDFDocument, rgb } from 'pdf-lib';
import { hexToRgb01 } from './fontMatcher';
import { applyEditsAndExport } from './pdfEditor';
import type {
  AddTextEdit,
  DocumentEdit,
  ImageOverlayEdit,
  PagePlanItem,
  SourceDocument,
  StandardFontFamily,
  TextAlign
} from './types';

export type CleanPagePresetKey =
  | 'a4'
  | 'letter'
  | 'legal'
  | 'a5'
  | 'square'
  | 'business-card'
  | 'custom';

export type CleanSizeUnit = 'mm' | 'in' | 'pt' | 'px';
export type CleanOrientation = 'portrait' | 'landscape';
export type CleanPdfTemplate = 'blank' | 'letterhead' | 'certificate' | 'memo';
export type CleanPageBorder = 'none' | 'thin' | 'double' | 'top-bar';
export type CleanLogoPosition = 'none' | 'left' | 'center' | 'right';
export type FontStylePresetKey =
  | 'modern-sans'
  | 'classic-serif'
  | 'executive-caps'
  | 'editorial-italic'
  | 'technical-mono';

export interface CleanPagePresetSpec {
  label: string;
  widthPt: number;
  heightPt: number;
  badge: string;
}

export const CLEAN_PAGE_PRESETS: Record<Exclude<CleanPagePresetKey, 'custom'>, CleanPagePresetSpec> = {
  a4: { label: 'A4 Standard', widthPt: 595.28, heightPt: 841.89, badge: '210 × 297 mm' },
  letter: { label: 'US Letter', widthPt: 612, heightPt: 792, badge: '8.5 × 11 in' },
  legal: { label: 'US Legal', widthPt: 612, heightPt: 1008, badge: '8.5 × 14 in' },
  a5: { label: 'A5 Compact', widthPt: 419.53, heightPt: 595.28, badge: '148 × 210 mm' },
  square: { label: 'Square Card', widthPt: 432, heightPt: 432, badge: '6 × 6 in' },
  'business-card': { label: 'Business Card', widthPt: 252, heightPt: 144, badge: '3.5 × 2 in' }
};

export interface FontStylePresetSpec {
  label: string;
  family: StandardFontFamily;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  uppercase: boolean;
  letterSpacingPt: number;
  inkHex: string;
  accentHex: string;
}

export const FONT_STYLE_PRESETS: Record<FontStylePresetKey, FontStylePresetSpec> = {
  'modern-sans': {
    label: 'Modern Sans',
    family: 'helvetica',
    bold: true,
    italic: false,
    underline: false,
    uppercase: false,
    letterSpacingPt: 0,
    inkHex: '#0f172a',
    accentHex: '#0066cc'
  },
  'classic-serif': {
    label: 'Classic Serif',
    family: 'times',
    bold: true,
    italic: false,
    underline: false,
    uppercase: false,
    letterSpacingPt: 0,
    inkHex: '#000000',
    accentHex: '#1e3a8a'
  },
  'executive-caps': {
    label: 'Executive Caps',
    family: 'helvetica',
    bold: true,
    italic: false,
    underline: false,
    uppercase: true,
    letterSpacingPt: 1.4,
    inkHex: '#111827',
    accentHex: '#111827'
  },
  'editorial-italic': {
    label: 'Editorial Italic',
    family: 'times',
    bold: false,
    italic: true,
    underline: false,
    uppercase: false,
    letterSpacingPt: 0.3,
    inkHex: '#1e293b',
    accentHex: '#7c2d12'
  },
  'technical-mono': {
    label: 'Technical Mono',
    family: 'courier',
    bold: true,
    italic: false,
    underline: false,
    uppercase: false,
    letterSpacingPt: 0.2,
    inkHex: '#0a0a0a',
    accentHex: '#15803d'
  }
};

export interface CleanPdfLogoInput {
  name: string;
  bytes: Uint8Array;
  mimeType: 'image/png' | 'image/jpeg';
  previewDataUrl: string;
  aspectRatio: number;
}

export interface CleanPdfConfig {
  pagePreset: CleanPagePresetKey;
  customWidth: number;
  customHeight: number;
  customUnit: CleanSizeUnit;
  orientation: CleanOrientation;
  pageCount: number;
  marginPt: number;
  backgroundHex: string;
  borderStyle: CleanPageBorder;
  accentHex: string;
  template: CleanPdfTemplate;
  fontFamily: StandardFontFamily;
  titleBold: boolean;
  titleItalic: boolean;
  titleUnderline: boolean;
  titleUppercase: boolean;
  letterSpacingPt: number;
  titleSizePt: number;
  bodySizePt: number;
  inkHex: string;
  titleAlign: TextAlign;
  titleText: string;
  subtitleText: string;
  bodyText: string;
  footerText: string;
  logo: CleanPdfLogoInput | null;
  logoPosition: CleanLogoPosition;
  logoWidthPt: number;
}

export function unitToPoints(value: number, unit: CleanSizeUnit): number {
  const safe = Number.isFinite(value) && value > 0 ? value : 1;
  switch (unit) {
    case 'mm':
      return (safe / 25.4) * 72;
    case 'in':
      return safe * 72;
    case 'px':
      return safe * 0.75;
    case 'pt':
    default:
      return safe;
  }
}

export function resolveCleanPageDimensions(config: Pick<
  CleanPdfConfig,
  'pagePreset' | 'customWidth' | 'customHeight' | 'customUnit' | 'orientation'
>): { widthPt: number; heightPt: number } {
  let rawW: number;
  let rawH: number;

  if (config.pagePreset === 'custom') {
    rawW = unitToPoints(config.customWidth, config.customUnit);
    rawH = unitToPoints(config.customHeight, config.customUnit);
  } else {
    const spec = CLEAN_PAGE_PRESETS[config.pagePreset];
    rawW = spec.widthPt;
    rawH = spec.heightPt;
  }

  // Clamp safely between 1 inch (72pt) and 40 inches (2880pt)
  rawW = Math.max(72, Math.min(2880, rawW));
  rawH = Math.max(72, Math.min(2880, rawH));

  if (config.orientation === 'landscape' && rawH > rawW) {
    return {
      widthPt: Number(rawH.toFixed(2)),
      heightPt: Number(rawW.toFixed(2))
    };
  }
  if (config.orientation === 'portrait' && rawW > rawH && config.pagePreset !== 'business-card' && config.pagePreset !== 'custom') {
    return {
      widthPt: Number(rawH.toFixed(2)),
      heightPt: Number(rawW.toFixed(2))
    };
  }

  return {
    widthPt: Number(rawW.toFixed(2)),
    heightPt: Number(rawH.toFixed(2))
  };
}

function toPdfColor(hex: string) {
  const { r, g, b } = hexToRgb01(hex);
  return rgb(r, g, b);
}

function makeCleanId(prefix: string, idx: number): string {
  return `${prefix}-${Date.now().toString(36)}-${idx}-${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Generates crisp vector base PDF bytes (exact page dimensions, clean background
 * color, and optional vector frame / accent bar) plus ready-to-edit overlays
 * (logo, heading, subtitle, body, footer) positioned cleanly inside margins.
 */
export async function buildCleanPdfBaseAndEdits(config: CleanPdfConfig): Promise<{
  basePdfBytes: Uint8Array;
  widthPt: number;
  heightPt: number;
  pageCount: number;
  createEditsForPage: (firstPagePlanId: string) => DocumentEdit[];
}> {
  const { widthPt, heightPt } = resolveCleanPageDimensions(config);
  const pageCount = Math.max(1, Math.min(25, Math.round(config.pageCount || 1)));
  const margin = Math.max(8, Math.min(Math.min(widthPt, heightPt) * 0.25, config.marginPt || 36));
  const bgHex = config.backgroundHex || '#ffffff';
  const accentHex = config.accentHex || '#1e3a8a';

  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.setCreator('localpdf');
  doc.setProducer('localpdf (client-side Clean PDF creator)');
  doc.setCreationDate(new Date());
  doc.setModificationDate(new Date());

  for (let p = 0; p < pageCount; p += 1) {
    const page = doc.addPage([widthPt, heightPt]);

    // Clean full-bleed background fill
    page.drawRectangle({
      x: 0,
      y: 0,
      width: widthPt,
      height: heightPt,
      color: toPdfColor(bgHex),
      borderWidth: 0
    });

    // Optional crisp vector page border / accent header bar
    if (config.borderStyle === 'thin') {
      const inset = Math.max(10, margin * 0.55);
      page.drawRectangle({
        x: inset,
        y: inset,
        width: Math.max(16, widthPt - inset * 2),
        height: Math.max(16, heightPt - inset * 2),
        borderColor: toPdfColor(accentHex),
        borderWidth: 1
      });
    } else if (config.borderStyle === 'double') {
      const outer = Math.max(10, margin * 0.5);
      const inner = outer + 5;
      page.drawRectangle({
        x: outer,
        y: outer,
        width: Math.max(16, widthPt - outer * 2),
        height: Math.max(16, heightPt - outer * 2),
        borderColor: toPdfColor(accentHex),
        borderWidth: 2
      });
      page.drawRectangle({
        x: inner,
        y: inner,
        width: Math.max(12, widthPt - inner * 2),
        height: Math.max(12, heightPt - inner * 2),
        borderColor: toPdfColor(accentHex),
        borderWidth: 0.75
      });
    } else if (config.borderStyle === 'top-bar') {
      const barH = Math.max(8, Math.min(18, heightPt * 0.018));
      page.drawRectangle({
        x: 0,
        y: heightPt - barH,
        width: widthPt,
        height: barH,
        color: toPdfColor(accentHex),
        borderWidth: 0
      });
    }

    // Subtle crisp header rule for Letterhead / Memo templates on page 1
    if (p === 0 && (config.template === 'letterhead' || config.template === 'memo')) {
      const hasLogo = Boolean(config.logo && config.logoPosition !== 'none');
      const logoH = hasLogo && config.logo ? config.logoWidthPt / Math.max(0.25, config.logo.aspectRatio) : 0;
      const headerBottom = heightPt - margin - Math.max(logoH + 14, config.titleSizePt * 2.4 + 24);
      if (headerBottom > margin + 60) {
        page.drawLine({
          start: { x: margin, y: headerBottom },
          end: { x: widthPt - margin, y: headerBottom },
          thickness: 1,
          color: toPdfColor(accentHex),
          opacity: 0.45
        });
      }
    }
  }

  const basePdfBytes = await doc.save();

  const createEditsForPage = (firstPagePlanId: string): DocumentEdit[] => {
    const edits: DocumentEdit[] = [];
    const usableW = Math.max(60, widthPt - margin * 2);
    const topBarOffset = config.borderStyle === 'top-bar' ? 16 : 0;
    const topY = heightPt - margin - topBarOffset;
    let cursorY = topY;

    // 1. Optional draggable & resizable Logo overlay
    let logoBlockBottom = topY;
    let titleStartX = margin;
    const hasLogo = Boolean(config.logo && config.logoPosition !== 'none');
    if (hasLogo && config.logo) {
      const logoW = Math.max(20, Math.min(usableW * 0.48, config.logoWidthPt || 56));
      const logoH = Math.max(16, Math.min(heightPt * 0.25, logoW / Math.max(0.2, config.logo.aspectRatio)));
      let logoX = margin;
      if (config.logoPosition === 'center') {
        logoX = (widthPt - logoW) / 2;
      } else if (config.logoPosition === 'right') {
        logoX = widthPt - margin - logoW;
      }
      const logoY = topY - logoH;
      logoBlockBottom = logoY;

      const logoEdit: ImageOverlayEdit = {
        id: makeCleanId('clean-logo', 0),
        kind: 'image',
        pagePlanId: firstPagePlanId,
        name: config.logo.name,
        bytes: config.logo.bytes.slice(),
        mimeType: config.logo.mimeType,
        previewDataUrl: config.logo.previewDataUrl,
        pdfX: Number(logoX.toFixed(2)),
        pdfY: Number(logoY.toFixed(2)),
        pdfWidth: Number(logoW.toFixed(2)),
        pdfHeight: Number(logoH.toFixed(2)),
        aspectRatio: config.logo.aspectRatio,
        lockAspectRatio: true,
        coverUnderlying: false,
        coverColorHex: bgHex,
        opacity: 1
      };
      edits.push(logoEdit);

      if (config.logoPosition === 'center') {
        cursorY = logoY - 16;
      } else if (config.logoPosition === 'left' && config.titleAlign === 'left') {
        titleStartX = margin + logoW + 14;
        cursorY = topY - Math.max(0, (logoH - config.titleSizePt * 1.6) * 0.3);
      }
    }

    // 2. Optional Title
    const trimmedTitle = config.titleText.trim();
    if (trimmedTitle.length > 0) {
      const titleSize = Math.max(9, Math.min(64, config.titleSizePt || 22));
      const titleX =
        config.titleAlign === 'center'
          ? widthPt / 2
          : config.titleAlign === 'right'
            ? widthPt - margin
            : titleStartX;
      const titleY = cursorY - titleSize;

      const titleEdit: AddTextEdit = {
        id: makeCleanId('clean-title', 1),
        kind: 'add-text',
        pagePlanId: firstPagePlanId,
        text: trimmedTitle,
        pdfX: Number(titleX.toFixed(2)),
        pdfY: Number(Math.max(margin + 20, titleY).toFixed(2)),
        fontFamily: config.fontFamily,
        bold: config.titleBold,
        italic: config.titleItalic,
        underline: config.titleUnderline,
        uppercase: config.titleUppercase,
        align: config.titleAlign,
        letterSpacingPt: config.letterSpacingPt || 0,
        lineHeight: 1.2,
        fontSizePt: titleSize,
        colorHex: config.inkHex || '#000000',
        opacity: 1
      };
      edits.push(titleEdit);
      cursorY = titleY - titleSize * 0.55;
    }

    // 3. Optional Subtitle
    const trimmedSub = config.subtitleText.trim();
    if (trimmedSub.length > 0) {
      const subSize = Math.max(8, Math.min(28, Math.round((config.bodySizePt || 11) * 1.05)));
      const subX =
        config.titleAlign === 'center'
          ? widthPt / 2
          : config.titleAlign === 'right'
            ? widthPt - margin
            : titleStartX;
      const subY = cursorY - subSize;

      const subEdit: AddTextEdit = {
        id: makeCleanId('clean-sub', 2),
        kind: 'add-text',
        pagePlanId: firstPagePlanId,
        text: trimmedSub,
        pdfX: Number(subX.toFixed(2)),
        pdfY: Number(Math.max(margin + 16, subY).toFixed(2)),
        fontFamily: config.fontFamily,
        bold: false,
        italic: config.template === 'certificate' || config.titleItalic,
        underline: false,
        uppercase: false,
        align: config.titleAlign,
        letterSpacingPt: config.letterSpacingPt ? Number((config.letterSpacingPt * 0.5).toFixed(2)) : 0,
        lineHeight: 1.25,
        fontSizePt: subSize,
        colorHex: config.accentHex || config.inkHex || '#334155',
        opacity: 0.92
      };
      edits.push(subEdit);
      cursorY = subY - subSize * 1.1;
    }

    // Ensure body starts cleanly below logo & header divider
    const headerBottom = Math.min(cursorY, logoBlockBottom - 20);
    const trimmedBody = config.bodyText.trim();
    if (trimmedBody.length > 0) {
      const bodySize = Math.max(7.5, Math.min(36, config.bodySizePt || 11));
      const bodyAlign: TextAlign = config.template === 'certificate' ? 'center' : 'left';
      const bodyX = bodyAlign === 'center' ? widthPt / 2 : margin;
      const bodyY = Math.max(margin + 36, headerBottom - 22);

      const bodyEdit: AddTextEdit = {
        id: makeCleanId('clean-body', 3),
        kind: 'add-text',
        pagePlanId: firstPagePlanId,
        text: trimmedBody,
        pdfX: Number(bodyX.toFixed(2)),
        pdfY: Number(bodyY.toFixed(2)),
        fontFamily: config.fontFamily,
        bold: false,
        italic: false,
        underline: false,
        uppercase: false,
        align: bodyAlign,
        letterSpacingPt: 0,
        lineHeight: 1.45,
        fontSizePt: bodySize,
        colorHex: config.inkHex || '#111827',
        opacity: 1
      };
      edits.push(bodyEdit);
    }

    // 4. Optional Footer
    const trimmedFooter = config.footerText.trim();
    if (trimmedFooter.length > 0) {
      const footerSize = Math.max(7, Math.min(14, (config.bodySizePt || 11) * 0.82));
      const footerEdit: AddTextEdit = {
        id: makeCleanId('clean-footer', 4),
        kind: 'add-text',
        pagePlanId: firstPagePlanId,
        text: trimmedFooter,
        pdfX: Number((widthPt / 2).toFixed(2)),
        pdfY: Number((margin * 0.72).toFixed(2)),
        fontFamily: config.fontFamily,
        bold: false,
        italic: false,
        underline: false,
        uppercase: false,
        align: 'center',
        letterSpacingPt: 0.2,
        lineHeight: 1.2,
        fontSizePt: Number(footerSize.toFixed(1)),
        colorHex: config.inkHex || '#334155',
        opacity: 0.75
      };
      edits.push(footerEdit);
    }

    return edits;
  };

  return {
    basePdfBytes,
    widthPt,
    heightPt,
    pageCount,
    createEditsForPage
  };
}

/**
 * Generates a ready-to-download final Clean PDF with all logo & styled text
 * elements baked cleanly as native crisp PDF vectors.
 */
export async function buildCleanPdfDownloadBytes(config: CleanPdfConfig): Promise<Uint8Array> {
  const { basePdfBytes, pageCount, createEditsForPage } = await buildCleanPdfBaseAndEdits(config);
  const srcId = 'clean-src';
  const sources: SourceDocument[] = [
    { id: srcId, name: 'clean.pdf', bytes: basePdfBytes, pageCount }
  ];
  const pagePlan: PagePlanItem[] = Array.from({ length: pageCount }, (_, i) => ({
    id: `clean-page-${i}`,
    sourceDocId: srcId,
    sourcePageIndex: i,
    rotationDelta: 0
  }));
  const edits = createEditsForPage(pagePlan[0].id);
  return applyEditsAndExport(sources, pagePlan, edits);
}
