import { enhanceCanvasInPlace, isEnhancementActive } from './documentEnhancer';
import { getResolvedCssFontStyle } from './fontStyleBrain';
import { computeReplacePatchRect, pdfRectToViewportRect } from './pdfEditor';
import type { LoadedPdfProxy } from './pdfInspector';
import type {
  AddTextEdit,
  DocumentEdit,
  PageEnhanceSettings,
  PagePlanItem,
  ReplaceTextEdit
} from './types';

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode overlay image for export.'));
    img.src = src;
  });
}

/**
 * Draws a seamlessly edge-blended background patch over an existing text region
 * by interpolating surrounding source pixels (top/bottom/left/right) and adding
 * subtle matched vintage paper grain when editing old/textured images.
 */
function paintSeamlessBackgroundPatch(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  edit: ReplaceTextEdit
) {
  const mode = edit.bgPatchMode ?? 'solid';
  ctx.save();

  if (mode === 'smart-blend' && w >= 4 && h >= 4) {
    // Interpolate smoothly from top edge to bottom edge & feather perimeter so box borders disappear
    const grad = ctx.createLinearGradient(x, y, x, y + h);
    grad.addColorStop(0, edit.bgTopHex || edit.backgroundHex);
    grad.addColorStop(0.5, edit.backgroundHex);
    grad.addColorStop(1, edit.bgBottomHex || edit.backgroundHex);
    ctx.fillStyle = grad;
    ctx.fillRect(x, y, w, h);

    // Subtle deterministic paper grain matching old/textured scans
    const grain = Math.max(0, Math.min(0.4, edit.grainAmount ?? 0));
    if (grain > 0.03) {
      const ix = Math.max(0, Math.floor(x));
      const iy = Math.max(0, Math.floor(y));
      const iw = Math.min(ctx.canvas.width - ix, Math.ceil(w));
      const ih = Math.min(ctx.canvas.height - iy, Math.ceil(h));
      if (iw > 2 && ih > 2) {
        try {
          const img = ctx.getImageData(ix, iy, iw, ih);
          const d = img.data;
          const amp = grain * 26;
          let seed = (ix * 73856093) ^ (iy * 19349663);
          for (let i = 0; i < d.length; i += 4) {
            seed = (seed * 1664525 + 1013904223) | 0;
            const n = ((seed >>> 24) / 255 - 0.5) * amp;
            d[i] = Math.max(0, Math.min(255, Math.round(d[i] + n)));
            d[i + 1] = Math.max(0, Math.min(255, Math.round(d[i + 1] + n)));
            d[i + 2] = Math.max(0, Math.min(255, Math.round(d[i + 2] + n)));
          }
          ctx.putImageData(img, ix, iy);
        } catch {
          // Ignore canvas readback restrictions
        }
      }
    }
  } else if (mode === 'gradient') {
    const grad = ctx.createLinearGradient(x, y, x, y + h);
    grad.addColorStop(0, edit.bgTopHex || edit.backgroundHex);
    grad.addColorStop(1, edit.bgBottomHex || edit.backgroundHex);
    ctx.fillStyle = grad;
    ctx.fillRect(x, y, w, h);
  } else {
    ctx.fillStyle = edit.backgroundHex;
    ctx.fillRect(x, y, w, h);
  }

  ctx.restore();
}

function drawCanvasTrackedText(
  ctx: CanvasRenderingContext2D,
  line: string,
  x: number,
  y: number,
  align: 'left' | 'center' | 'right',
  trackingPx: number,
  underline: boolean,
  fontSizePx: number
) {
  if (!line) return;
  let totalW = ctx.measureText(line).width;
  if (trackingPx > 0.05 && line.length > 1) {
    totalW += trackingPx * (line.length - 1);
  }
  let startX = x;
  if (align === 'center') startX = x - totalW / 2;
  else if (align === 'right') startX = x - totalW;

  if (trackingPx <= 0.05) {
    ctx.fillText(line, startX, y);
  } else {
    let cursor = startX;
    for (const ch of line) {
      ctx.fillText(ch, cursor, y);
      cursor += ctx.measureText(ch).width + trackingPx;
    }
  }

  if (underline) {
    ctx.fillRect(
      startX,
      y + Math.max(1, fontSizePx * 0.11),
      totalW,
      Math.max(1, fontSizePx * 0.065)
    );
  }
}

/**
 * Renders an extended/vintage/custom-font text edit as a crisp 4x Retina PNG
 * patch for lossless embedding into PDFs when standard PDF fonts are insufficient.
 */
export async function renderStyledTextPatchPng(
  edit: ReplaceTextEdit | AddTextEdit
): Promise<{
  pngBytes: Uint8Array;
  pdfX: number;
  pdfY: number;
  pdfWidth: number;
  pdfHeight: number;
} | null> {
  if (typeof document === 'undefined') return null;

  const rawText = edit.uppercase ? edit.text.toUpperCase() : edit.text;
  const lines = rawText.split(/\r?\n/);
  const cssFont = getResolvedCssFontStyle({
    fontFamily: edit.fontFamily,
    visualFontFamily: edit.visualFontFamily,
    customFontName: edit.customFontName,
    bold: edit.bold,
    italic: edit.italic,
    fontWeight: edit.fontWeight
  });

  const renderScale = 4; // ~288–320 DPI print-sharp retina patch
  const fontSizePx = edit.fontSizePt * renderScale;
  const trackingPx = Math.max(0, (edit.letterSpacingPt ?? 0) * renderScale);

  // Measure actual text bounds on temporary canvas
  const measureCanvas = document.createElement('canvas');
  const mctx = measureCanvas.getContext('2d');
  if (!mctx) return null;
  mctx.font = `${cssFont.fontStyle} ${cssFont.fontWeight} ${fontSizePx}px ${cssFont.fontFamily}`;

  let maxLineW = 12 * renderScale;
  for (const l of lines) {
    const w = mctx.measureText(l || ' ').width + Math.max(0, l.length - 1) * trackingPx;
    if (w > maxLineW) maxLineW = w;
  }

  const lineStepPt = edit.fontSizePt * (edit.lineHeight ?? (edit.kind === 'replace-text' ? 1.22 : 1.25));

  let pdfX: number;
  let pdfY: number;
  let pdfWidth: number;
  let pdfHeight: number;
  let textStartXPt: number;
  let firstBaselineFromTopPt: number;

  if (edit.kind === 'replace-text') {
    const patch = computeReplacePatchRect(edit);
    const neededW = maxLineW / renderScale + Math.max(4, edit.paddingPt * 2);
    const neededH = lines.length * lineStepPt + edit.fontSizePt * 0.3;
    pdfX = patch.x;
    pdfWidth = Math.max(patch.width, neededW);
    const patchTop = patch.y + patch.height;
    pdfHeight = Math.max(patch.height, neededH);
    pdfY = patchTop - pdfHeight;

    const anchorX =
      edit.align === 'center'
        ? edit.patchRect.x + edit.patchRect.width / 2
        : edit.align === 'right'
          ? edit.patchRect.x + edit.patchRect.width
          : edit.pdfX;
    textStartXPt = anchorX - pdfX;
    firstBaselineFromTopPt = patchTop - edit.baselineY;
  } else {
    const padX = edit.backgroundHex ? 6 : 2;
    const padY = edit.backgroundHex ? 5 : 2;
    const textW = maxLineW / renderScale;
    const totalH = (lines.length - 1) * lineStepPt + edit.fontSizePt * 1.25;
    const leftPt =
      edit.align === 'center'
        ? edit.pdfX - textW / 2
        : edit.align === 'right'
          ? edit.pdfX - textW
          : edit.pdfX;
    pdfX = leftPt - padX;
    pdfWidth = textW + padX * 2;
    pdfHeight = totalH + padY * 2;
    pdfY = edit.pdfY - (lines.length - 1) * lineStepPt - edit.fontSizePt * 0.28 - padY;
    textStartXPt = edit.pdfX - pdfX;
    firstBaselineFromTopPt = pdfY + pdfHeight - edit.pdfY;
  }

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(4, Math.ceil(pdfWidth * renderScale));
  canvas.height = Math.max(4, Math.ceil(pdfHeight * renderScale));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  if (edit.kind === 'replace-text' && edit.coverOriginal) {
    paintSeamlessBackgroundPatch(ctx, 0, 0, canvas.width, canvas.height, edit);
  } else if (edit.kind === 'add-text' && edit.backgroundHex) {
    ctx.save();
    ctx.globalAlpha = edit.opacity;
    ctx.fillStyle = edit.backgroundHex;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.restore();
  }

  ctx.save();
  ctx.font = `${cssFont.fontStyle} ${cssFont.fontWeight} ${fontSizePx}px ${cssFont.fontFamily}`;
  ctx.fillStyle = edit.colorHex;
  ctx.textBaseline = 'alphabetic';
  ctx.globalAlpha =
    edit.kind === 'replace-text' ? (edit.inkOpacity ?? 1) : edit.opacity;

  const softness = edit.naturalSoftnessPx ?? 0;
  if (softness > 0.05) {
    ctx.filter = `blur(${(softness * (renderScale / 2)).toFixed(2)}px)`;
  }

  lines.forEach((line, idx) => {
    drawCanvasTrackedText(
      ctx,
      line,
      textStartXPt * renderScale,
      (firstBaselineFromTopPt + idx * lineStepPt) * renderScale,
      edit.align ?? 'left',
      trackingPx,
      Boolean(edit.underline),
      fontSizePx
    );
  });
  ctx.restore();

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return null;
  const pngBytes = new Uint8Array(await blob.arrayBuffer());
  return { pngBytes, pdfX, pdfY, pdfWidth, pdfHeight };
}

/**
 * Exports any active page (Direct Image Mode or PDF page) with ALL edits,
 * matched old/new fonts, seamless background patches, images, stamps, and
 * signatures directly to a crisp HD PNG or JPEG file completely in browser.
 */
export async function exportEditedPageAsImageBytes(
  pdfDoc: LoadedPdfProxy | null,
  planItem: PagePlanItem,
  pageEdits: DocumentEdit[],
  options: {
    format: 'png' | 'jpeg';
    quality?: number;
    enhanceSettings?: PageEnhanceSettings | null;
  }
): Promise<Uint8Array> {
  let pageWidthPt = planItem.blankWidthPt ?? 612;
  let pageHeightPt = planItem.blankHeightPt ?? 792;
  let renderScale = 2.5;

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D context unavailable for image export.');

  if (!planItem.isBlank && pdfDoc) {
    const page = await pdfDoc.getPage(planItem.sourcePageIndex + 1);
    const totalRotation = ((page.rotate || 0) + planItem.rotationDelta) % 360;
    const unscaled = page.getViewport({ scale: 1, rotation: totalRotation });
    pageWidthPt = unscaled.width;
    pageHeightPt = unscaled.height;
    const maxPt = Math.max(pageWidthPt, pageHeightPt, 1);
    const targetMaxPx = options.enhanceSettings?.upscale2x ? 2800 : 2200;
    renderScale = Math.max(2.0, Math.min(3.5, targetMaxPx / maxPt));
    const viewport = page.getViewport({ scale: renderScale, rotation: totalRotation });

    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;

    if (options.enhanceSettings && isEnhancementActive(options.enhanceSettings)) {
      enhanceCanvasInPlace(canvas, options.enhanceSettings);
    }
  } else {
    canvas.width = Math.max(1, Math.floor(pageWidthPt * renderScale));
    canvas.height = Math.max(1, Math.floor(pageHeightPt * renderScale));
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  // Composite every edit cleanly in exact z-order
  for (const edit of pageEdits) {
    if (edit.kind === 'replace-text') {
      if (edit.coverOriginal) {
        const patch = computeReplacePatchRect(edit);
        const vp = pdfRectToViewportRect(patch, pageHeightPt, renderScale);
        paintSeamlessBackgroundPatch(ctx, vp.x, vp.y, vp.width, vp.height, edit);
      }

      const rawText = edit.uppercase ? edit.text.toUpperCase() : edit.text;
      if (rawText.trim().length > 0) {
        const cssFont = getResolvedCssFontStyle({
          fontFamily: edit.fontFamily,
          visualFontFamily: edit.visualFontFamily,
          customFontName: edit.customFontName,
          bold: edit.bold,
          italic: edit.italic,
          fontWeight: edit.fontWeight
        });
        const fontSizePx = edit.fontSizePt * renderScale;
        const lineHeightPx = fontSizePx * (edit.lineHeight ?? 1.22);
        const trackingPx = Math.max(0, (edit.letterSpacingPt ?? 0) * renderScale);
        const anchorPtX =
          edit.align === 'center'
            ? edit.patchRect.x + edit.patchRect.width / 2
            : edit.align === 'right'
              ? edit.patchRect.x + edit.patchRect.width
              : edit.pdfX;
        const startX = anchorPtX * renderScale;
        const baselineVpY = (pageHeightPt - edit.baselineY) * renderScale;

        ctx.save();
        ctx.font = `${cssFont.fontStyle} ${cssFont.fontWeight} ${fontSizePx}px ${cssFont.fontFamily}`;
        ctx.fillStyle = edit.colorHex;
        ctx.textBaseline = 'alphabetic';
        ctx.globalAlpha = edit.inkOpacity ?? 1;
        if ((edit.naturalSoftnessPx ?? 0) > 0.05) {
          ctx.filter = `blur(${((edit.naturalSoftnessPx ?? 0) * (renderScale / 2)).toFixed(2)}px)`;
        }

        rawText.split(/\r?\n/).forEach((line, idx) => {
          drawCanvasTrackedText(
            ctx,
            line,
            startX,
            baselineVpY + idx * lineHeightPx,
            edit.align ?? 'left',
            trackingPx,
            Boolean(edit.underline),
            fontSizePx
          );
        });
        ctx.restore();
      }
    } else if (edit.kind === 'add-text') {
      const rawText = edit.uppercase ? edit.text.toUpperCase() : edit.text;
      if (rawText.trim().length === 0) continue;
      const cssFont = getResolvedCssFontStyle({
        fontFamily: edit.fontFamily,
        visualFontFamily: edit.visualFontFamily,
        customFontName: edit.customFontName,
        bold: edit.bold,
        italic: edit.italic,
        fontWeight: edit.fontWeight
      });
      const fontSizePx = edit.fontSizePt * renderScale;
      const lineHeightPx = fontSizePx * (edit.lineHeight ?? 1.25);
      const trackingPx = Math.max(0, (edit.letterSpacingPt ?? 0) * renderScale);
      const xPx = edit.pdfX * renderScale;
      const yPx = (pageHeightPt - edit.pdfY) * renderScale;
      const lines = rawText.split(/\r?\n/);

      ctx.save();
      ctx.font = `${cssFont.fontStyle} ${cssFont.fontWeight} ${fontSizePx}px ${cssFont.fontFamily}`;
      ctx.textBaseline = 'alphabetic';
      ctx.globalAlpha = edit.opacity;

      if (edit.backgroundHex) {
        let maxW = 24 * renderScale;
        for (const l of lines) {
          maxW = Math.max(maxW, ctx.measureText(l).width + Math.max(0, l.length - 1) * trackingPx);
        }
        const padX = 5 * renderScale;
        const padY = 4 * renderScale;
        const bgX =
          edit.align === 'center' ? xPx - maxW / 2 : edit.align === 'right' ? xPx - maxW : xPx;
        ctx.fillStyle = edit.backgroundHex;
        ctx.fillRect(
          bgX - padX,
          yPx - fontSizePx * 0.9 - padY,
          maxW + padX * 2,
          lines.length * lineHeightPx + padY * 2
        );
      }

      ctx.fillStyle = edit.colorHex;
      lines.forEach((line, idx) => {
        drawCanvasTrackedText(
          ctx,
          line,
          xPx,
          yPx + idx * lineHeightPx,
          edit.align ?? 'left',
          trackingPx,
          Boolean(edit.underline),
          fontSizePx
        );
      });
      ctx.restore();
    } else if (edit.kind === 'shape') {
      const vp = pdfRectToViewportRect(
        { x: edit.pdfX, y: edit.pdfY, width: edit.pdfWidth, height: edit.pdfHeight },
        pageHeightPt,
        renderScale
      );
      ctx.save();
      ctx.globalAlpha = edit.opacity;
      if (edit.shapeType === 'line') {
        ctx.strokeStyle = edit.strokeHex;
        ctx.lineWidth = Math.max(1, edit.strokeWidthPt * renderScale);
        ctx.beginPath();
        ctx.moveTo(vp.x, vp.y + vp.height / 2);
        ctx.lineTo(vp.x + vp.width, vp.y + vp.height / 2);
        ctx.stroke();
      } else {
        ctx.fillStyle = edit.fillHex;
        ctx.fillRect(vp.x, vp.y, vp.width, vp.height);
        if (edit.shapeType === 'rect' && edit.strokeWidthPt > 0) {
          ctx.strokeStyle = edit.strokeHex;
          ctx.lineWidth = edit.strokeWidthPt * renderScale;
          ctx.strokeRect(vp.x, vp.y, vp.width, vp.height);
        }
      }
      ctx.restore();
    } else if (edit.kind === 'image' && edit.previewDataUrl) {
      const vp = pdfRectToViewportRect(
        { x: edit.pdfX, y: edit.pdfY, width: edit.pdfWidth, height: edit.pdfHeight },
        pageHeightPt,
        renderScale
      );
      ctx.save();
      if (edit.coverUnderlying) {
        ctx.fillStyle = edit.coverColorHex;
        ctx.fillRect(vp.x - 1, vp.y - 1, vp.width + 2, vp.height + 2);
      }
      ctx.globalAlpha = edit.opacity;
      const img = await loadImageElement(edit.previewDataUrl);
      ctx.drawImage(img, vp.x, vp.y, vp.width, vp.height);
      ctx.restore();
    } else if (edit.kind === 'stamp') {
      const vp = pdfRectToViewportRect(
        { x: edit.pdfX, y: edit.pdfY, width: edit.pdfWidth, height: edit.pdfHeight },
        pageHeightPt,
        renderScale
      );
      ctx.save();
      if (edit.coverUnderlying) {
        ctx.fillStyle = edit.coverColorHex || '#ffffff';
        ctx.fillRect(vp.x - 1, vp.y - 1, vp.width + 2, vp.height + 2);
      }
      ctx.translate(vp.x + vp.width / 2, vp.y + vp.height / 2);
      ctx.rotate(((edit.rotationDeg || 0) * Math.PI) / 180);
      ctx.globalAlpha = edit.opacity ?? 0.9;

      if (edit.mode === 'image' && edit.previewDataUrl) {
        const img = await loadImageElement(edit.previewDataUrl);
        ctx.drawImage(img, -vp.width / 2, -vp.height / 2, vp.width, vp.height);
      } else {
        const w = vp.width;
        const h = vp.height;
        const col = edit.colorHex || '#b91c1c';
        if (edit.style === 'filled') {
          ctx.fillStyle = col;
          ctx.fillRect(-w / 2, -h / 2, w, h);
        } else {
          ctx.strokeStyle = col;
          ctx.lineWidth = (edit.style === 'double' ? 2.2 : 2.6) * renderScale;
          ctx.strokeRect(-w / 2, -h / 2, w, h);
          if (edit.style === 'double') {
            const ins = 4 * renderScale;
            ctx.lineWidth = 1 * renderScale;
            ctx.strokeRect(-w / 2 + ins, -h / 2 + ins, w - ins * 2, h - ins * 2);
          }
        }
        const mainText = (edit.text || 'STAMP').trim().toUpperCase();
        const subText = (edit.subtitle || '').trim();
        const mainSize = Math.max(10, Math.min(h * (subText ? 0.34 : 0.45), (w * 0.85) / Math.max(4, mainText.length * 0.65)));
        ctx.fillStyle = edit.style === 'filled' ? '#ffffff' : col;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `700 ${mainSize}px Helvetica, Arial, sans-serif`;
        ctx.fillText(mainText, 0, subText ? -h * 0.1 : 0);
        if (subText) {
          ctx.font = `500 ${Math.max(8, mainSize * 0.46)}px Helvetica, Arial, sans-serif`;
          ctx.fillText(subText, 0, h * 0.24);
        }
      }
      ctx.restore();
    } else if (edit.kind === 'signature') {
      const vp = pdfRectToViewportRect(
        { x: edit.pdfX, y: edit.pdfY, width: edit.pdfWidth, height: edit.pdfHeight },
        pageHeightPt,
        renderScale
      );
      ctx.save();
      if (edit.coverUnderlying) {
        ctx.fillStyle = edit.coverColorHex || '#ffffff';
        ctx.fillRect(vp.x - 1, vp.y - 1, vp.width + 2, vp.height + 2);
      }
      ctx.globalAlpha = edit.opacity ?? 1;
      if ((edit.mode === 'drawn' || edit.mode === 'image') && edit.previewDataUrl) {
        const img = await loadImageElement(edit.previewDataUrl);
        ctx.drawImage(img, vp.x, vp.y, vp.width, vp.height);
      } else if (edit.typedText) {
        const cssFont = getResolvedCssFontStyle({
          fontFamily: edit.fontFamily,
          bold: false,
          italic: true
        });
        ctx.font = `${cssFont.fontStyle} 400 ${edit.fontSizePt * renderScale}px ${cssFont.fontFamily}`;
        ctx.fillStyle = edit.inkHex;
        ctx.textBaseline = 'alphabetic';
        ctx.fillText(edit.typedText, vp.x + 4 * renderScale, vp.y + vp.height * 0.66);
      }
      if (edit.showBaseline) {
        ctx.strokeStyle = '#71717a';
        ctx.lineWidth = Math.max(1, 0.75 * renderScale);
        ctx.beginPath();
        ctx.moveTo(vp.x, vp.y + vp.height - 6 * renderScale);
        ctx.lineTo(vp.x + vp.width, vp.y + vp.height - 6 * renderScale);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  const mime = options.format === 'jpeg' ? 'image/jpeg' : 'image/png';
  const quality = options.format === 'jpeg' ? (options.quality ?? 0.95) : undefined;
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, quality));
  if (!blob) throw new Error('Failed to encode edited image.');
  return new Uint8Array(await blob.arrayBuffer());
}
