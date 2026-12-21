import { PDFDocument, degrees } from 'pdf-lib';
import { createEnhanceSettings, enhanceImageBytesToCrispPng, isEnhancementActive } from './documentEnhancer';
import { detectImageFormat } from './pdfEditor';
import { bytesToDataUrl } from './samplePdf';
import type { EnhancePreset, RotationDelta } from './types';

export type ImagePageSize = 'a4' | 'a4-landscape' | 'letter' | 'fit';

export interface ImagePageInput {
  id: string;
  name: string;
  bytes: Uint8Array;
  mimeType: 'image/png' | 'image/jpeg';
  previewDataUrl: string;
  widthPx: number;
  heightPx: number;
  rotation: RotationDelta;
}

export interface ImageToPdfOptions {
  pageSize: ImagePageSize;
  marginPt: number;
  fitMode?: 'contain' | 'cover';
  enhancePreset?: EnhancePreset;
}

export interface ComputedImagePlacement {
  pageWidthPt: number;
  pageHeightPt: number;
  drawX: number;
  drawY: number;
  drawWidth: number;
  drawHeight: number;
  pdfRotateDeg: number;
}

const FIXED_PAGE_SIZES: Record<Exclude<ImagePageSize, 'fit'>, { width: number; height: number }> = {
  a4: { width: 595.28, height: 841.89 },
  'a4-landscape': { width: 841.89, height: 595.28 },
  letter: { width: 612, height: 792 }
};

function isSupportedNativeImageBytes(bytes: Uint8Array): 'image/png' | 'image/jpeg' | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  return null;
}

/**
 * Pure geometry helper that computes the target PDF page size and exact
 * pdf-lib drawImage placement (compensating for bottom-left rotation pivot)
 * so 0/90/180/270-degree clockwise rotations stay centered and clipped cleanly.
 */
export function computePageAndImagePlacement(
  imgWidthPx: number,
  imgHeightPx: number,
  rotationCW: RotationDelta,
  options: ImageToPdfOptions
): ComputedImagePlacement {
  const safeW = Math.max(1, imgWidthPx);
  const safeH = Math.max(1, imgHeightPx);
  const swapped = rotationCW === 90 || rotationCW === 270;
  const visualAspectW = swapped ? safeH : safeW;
  const visualAspectH = swapped ? safeW : safeH;
  const margin = Math.max(0, options.marginPt);

  let pageWidthPt: number;
  let pageHeightPt: number;

  if (options.pageSize === 'fit') {
    // Convert 96 DPI CSS pixels -> 72pt PDF points, clamping very large phone photos cleanly
    const maxDim = Math.max(visualAspectW, visualAspectH);
    const scaleFactor = maxDim * 0.75 > 1200 ? 1200 / maxDim : 0.75;
    const contentW = Math.max(144, visualAspectW * scaleFactor);
    const contentH = Math.max(144, visualAspectH * scaleFactor);
    pageWidthPt = Number((contentW + margin * 2).toFixed(2));
    pageHeightPt = Number((contentH + margin * 2).toFixed(2));
  } else {
    const fixed = FIXED_PAGE_SIZES[options.pageSize];
    pageWidthPt = fixed.width;
    pageHeightPt = fixed.height;
  }

  const availW = Math.max(24, pageWidthPt - margin * 2);
  const availH = Math.max(24, pageHeightPt - margin * 2);

  const scaleContain = Math.min(availW / visualAspectW, availH / visualAspectH);
  const scaleCover = Math.max(availW / visualAspectW, availH / visualAspectH);
  const scale = options.fitMode === 'cover' ? scaleCover : scaleContain;

  const visW = visualAspectW * scale;
  const visH = visualAspectH * scale;
  const boxX = (pageWidthPt - visW) / 2;
  const boxY = (pageHeightPt - visH) / 2;

  const drawWidth = swapped ? visH : visW;
  const drawHeight = swapped ? visW : visH;

  // pdf-lib rotates counter-clockwise around (drawX, drawY)
  if (rotationCW === 90) {
    return {
      pageWidthPt,
      pageHeightPt,
      drawX: Number(boxX.toFixed(2)),
      drawY: Number((boxY + drawWidth).toFixed(2)),
      drawWidth: Number(drawWidth.toFixed(2)),
      drawHeight: Number(drawHeight.toFixed(2)),
      pdfRotateDeg: 270
    };
  }

  if (rotationCW === 180) {
    return {
      pageWidthPt,
      pageHeightPt,
      drawX: Number((boxX + drawWidth).toFixed(2)),
      drawY: Number((boxY + drawHeight).toFixed(2)),
      drawWidth: Number(drawWidth.toFixed(2)),
      drawHeight: Number(drawHeight.toFixed(2)),
      pdfRotateDeg: 180
    };
  }

  if (rotationCW === 270) {
    return {
      pageWidthPt,
      pageHeightPt,
      drawX: Number((boxX + drawHeight).toFixed(2)),
      drawY: Number(boxY.toFixed(2)),
      drawWidth: Number(drawWidth.toFixed(2)),
      drawHeight: Number(drawHeight.toFixed(2)),
      pdfRotateDeg: 90
    };
  }

  return {
    pageWidthPt,
    pageHeightPt,
    drawX: Number(boxX.toFixed(2)),
    drawY: Number(boxY.toFixed(2)),
    drawWidth: Number(drawWidth.toFixed(2)),
    drawHeight: Number(drawHeight.toFixed(2)),
    pdfRotateDeg: 0
  };
}

/**
 * Normalizes any browser-decodable image file (JPG, PNG, WebP, BMP, GIF, SVG)
 * into clean PNG or JPEG bytes ready for pdf-lib embedding.
 */
export async function normalizeBrowserImageFile(file: File): Promise<{
  bytes: Uint8Array;
  mimeType: 'image/png' | 'image/jpeg';
  previewDataUrl: string;
  widthPx: number;
  heightPx: number;
}> {
  const rawBytes = new Uint8Array(await file.arrayBuffer());
  const nativeMime = isSupportedNativeImageBytes(rawBytes);

  if (nativeMime) {
    const previewDataUrl = bytesToDataUrl(rawBytes, nativeMime);
    const dims = await new Promise<{ w: number; h: number }>((resolve) => {
      const img = new Image();
      img.onload = () => resolve({ w: img.naturalWidth || 800, h: img.naturalHeight || 600 });
      img.onerror = () => resolve({ w: 800, h: 600 });
      img.src = previewDataUrl;
    });
    return {
      bytes: rawBytes,
      mimeType: nativeMime,
      previewDataUrl,
      widthPx: dims.w,
      heightPx: dims.h
    };
  }

  // Convert WebP / GIF / BMP / SVG via offscreen browser canvas to crisp PNG
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Unsupported or corrupted image "${file.name}"`));
      el.src = objectUrl;
    });

    const w = Math.max(1, img.naturalWidth || 800);
    const h = Math.max(1, img.naturalHeight || 600);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not initialize canvas context for image conversion.');
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, w, h);

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) {
      throw new Error(`Failed to encode "${file.name}" to PNG.`);
    }
    const pngBytes = new Uint8Array(await blob.arrayBuffer());
    return {
      bytes: pngBytes,
      mimeType: 'image/png',
      previewDataUrl: bytesToDataUrl(pngBytes, 'image/png'),
      widthPx: w,
      heightPx: h
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Converts one or more PNG/JPEG image inputs into a clean, multi-page PDF
 * completely inside browser memory (0 bytes uploaded, zero watermarks).
 */
export async function buildPdfFromImages(
  images: ImagePageInput[],
  options: ImageToPdfOptions
): Promise<Uint8Array> {
  if (images.length === 0) {
    throw new Error('Add at least one image to create a PDF.');
  }

  const pdfDoc = await PDFDocument.create({ updateMetadata: false });
  pdfDoc.setCreator('localpdf');
  pdfDoc.setProducer('localpdf (client-side Image to PDF engine)');
  pdfDoc.setCreationDate(new Date());
  pdfDoc.setModificationDate(new Date());

  const enhanceSettings =
    options.enhancePreset && options.enhancePreset !== 'original'
      ? createEnhanceSettings(options.enhancePreset)
      : null;

  for (const imgInput of images) {
    let targetBytes = imgInput.bytes;
    let targetMime = imgInput.mimeType;
    let targetW = imgInput.widthPx;
    let targetH = imgInput.heightPx;

    if (
      enhanceSettings &&
      isEnhancementActive(enhanceSettings) &&
      typeof document !== 'undefined'
    ) {
      const enhanced = await enhanceImageBytesToCrispPng(
        imgInput.bytes,
        imgInput.mimeType,
        enhanceSettings
      );
      targetBytes = enhanced.bytes;
      targetMime = enhanced.mimeType;
      if (enhanced.widthPx > 0 && enhanced.heightPx > 0) {
        targetW = enhanced.widthPx;
        targetH = enhanced.heightPx;
      }
    }

    const fmt = detectImageFormat(targetBytes, targetMime);
    const embedded =
      fmt === 'png'
        ? await pdfDoc.embedPng(targetBytes)
        : await pdfDoc.embedJpg(targetBytes);

    const placement = computePageAndImagePlacement(
      targetW || embedded.width,
      targetH || embedded.height,
      imgInput.rotation,
      options
    );

    const page = pdfDoc.addPage([placement.pageWidthPt, placement.pageHeightPt]);
    page.drawImage(embedded, {
      x: placement.drawX,
      y: placement.drawY,
      width: placement.drawWidth,
      height: placement.drawHeight,
      rotate: placement.pdfRotateDeg !== 0 ? degrees(placement.pdfRotateDeg) : undefined
    });
  }

  return pdfDoc.save();
}
