import type { EnhancePreset, PageEnhanceSettings } from './types';

export const ENHANCE_PRESETS: Record<
  EnhancePreset,
  {
    label: string;
    shortLabel: string;
    description: string;
    settings: PageEnhanceSettings;
  }
> = {
  original: {
    label: 'Original (Untouched)',
    shortLabel: 'Original',
    description: 'Keep exact original pixels with zero processing.',
    settings: {
      preset: 'original',
      sharpness: 0,
      inkDepth: 0,
      paperClean: 0,
      vibrance: 0,
      upscale2x: false
    }
  },
  'crisp-document': {
    label: 'Crisp Document HD',
    shortLabel: 'Crisp Doc',
    description: 'Pure white paper, deep sharp black text & borders, vibrant logos.',
    settings: {
      preset: 'crisp-document',
      sharpness: 65,
      inkDepth: 70,
      paperClean: 60,
      vibrance: 34,
      upscale2x: true
    }
  },
  'ultra-print': {
    label: 'Ultra Sharp Print (2x)',
    shortLabel: 'Ultra Print',
    description: 'Maximum laser-print restoration for faded or blurry photos & scans.',
    settings: {
      preset: 'ultra-print',
      sharpness: 88,
      inkDepth: 88,
      paperClean: 78,
      vibrance: 42,
      upscale2x: true
    }
  },
  'vivid-color': {
    label: 'Vivid Color & Contrast',
    shortLabel: 'Vivid',
    description: 'Richer colors, crisp contrast, and clean highlights for brochures or photos.',
    settings: {
      preset: 'vivid-color',
      sharpness: 45,
      inkDepth: 36,
      paperClean: 22,
      vibrance: 64,
      upscale2x: false
    }
  }
};

export function createEnhanceSettings(preset: EnhancePreset = 'original'): PageEnhanceSettings {
  return { ...ENHANCE_PRESETS[preset].settings };
}

export function isEnhancementActive(settings?: PageEnhanceSettings | null): boolean {
  if (!settings) return false;
  return (
    settings.preset !== 'original' ||
    settings.sharpness > 0 ||
    settings.inkDepth > 0 ||
    settings.paperClean > 0 ||
    settings.vibrance > 0 ||
    settings.upscale2x
  );
}

function clamp255(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
}

/**
 * Pure, deterministic pixel DSP pipeline for scanned documents, vouchers,
 * screenshots, and photos:
 *  1. Color-preserving paper whitening (lifts gray/yellowish scan backgrounds
 *     to pure white without washing out colored seals, logos, or badges).
 *  2. Deep crisp ink curve (transforms dull gray #444/#555 text & thin borders
 *     into rich print-ready ink while preserving smooth anti-aliased edges).
 *  3. Selective vibrance boost (enriches colored crests, stamps, and headers).
 *  4. Luminance-only 3x3 Unsharp Mask (razor-sharp text & table rules with
 *     zero color-fringing halos).
 */
export function enhanceImageDataPixels(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  settings: PageEnhanceSettings
): Uint8ClampedArray {
  if (!isEnhancementActive(settings) || width < 2 || height < 2) {
    return data;
  }

  const sharpness = Math.max(0, Math.min(100, settings.sharpness)) / 100;
  const inkDepth = Math.max(0, Math.min(100, settings.inkDepth)) / 100;
  const paperClean = Math.max(0, Math.min(100, settings.paperClean)) / 100;
  const vibrance = Math.max(0, Math.min(100, settings.vibrance)) / 100;

  const pixelCount = width * height;
  const lumaBuf = sharpness > 0 ? new Float32Array(pixelCount) : null;

  // Thresholds calibrated for crisp print aesthetics without crushing fine detail
  const whiteClip = 250 - paperClean * 42; // e.g., 225 at paperClean=0.6
  const blackCrush = inkDepth * 34; // pulls faint dark grays down to solid black
  const midGamma = 1 + inkDepth * 0.55; // darkens mid-dark strokes smoothly

  // Pass 1: Tone, paper clean, ink depth, and chromatic vibrance
  for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
    let r = data[i];
    let g = data[i + 1];
    let b = data[i + 2];

    const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
    const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
    const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;

    // 1. Adaptive neutral paper whitening (snaps neutral off-white/gray scans cleanly to #ffffff
    //    while keeping colored logos, crests, and stamps untouched)
    if (paperClean > 0 && sat < 0.24 && luma > whiteClip - 26) {
      const neutralWeight = sat <= 0.1 ? 1 : Math.max(0, 1 - (sat - 0.1) / 0.14);
      if (luma >= whiteClip) {
        const pull = Math.min(1, neutralWeight * (0.88 + 0.22 * paperClean));
        r = r + (255 - r) * pull;
        g = g + (255 - g) * pull;
        b = b + (255 - b) * pull;
      } else {
        // Soft knee transition below whiteClip so borders/anti-aliasing never clip harshly
        const t = (luma - (whiteClip - 26)) / 26;
        const softLift = t * t * (255 - luma) * 0.55 * paperClean * neutralWeight;
        r += softLift;
        g += softLift;
        b += softLift;
      }
    }

    // 2. Deep crisp ink enhancement for text, table rules, and fine line art
    if (inkDepth > 0 && luma < 205) {
      const neutralMask = sat < 0.28 ? 1 : Math.max(0.25, 1 - (sat - 0.28) * 1.4);
      const norm = Math.max(0, Math.min(1, (luma - blackCrush) / Math.max(1, whiteClip - blackCrush)));
      // Smooth S-shaped dark curve: deepens dark text strongly, leaves light grays clean
      const curved = Math.pow(norm, midGamma) * 255;
      const targetLuma = luma + (curved - luma) * neutralMask * (0.55 + 0.45 * inkDepth);

      if (luma > 1) {
        const ratio = Math.max(0, targetLuma / luma);
        // Slightly neutralize dull brownish/bluish cast on dark black text
        if (sat < 0.18 && luma < 120) {
          const avg = targetLuma;
          const deTint = 0.5 * inkDepth;
          r = r * ratio * (1 - deTint) + avg * deTint;
          g = g * ratio * (1 - deTint) + avg * deTint;
          b = b * ratio * (1 - deTint) + avg * deTint;
        } else {
          r *= ratio;
          g *= ratio;
          b *= ratio;
        }
      } else {
        r = 0;
        g = 0;
        b = 0;
      }
    }

    // 3. Preserve and enrich colored logos, crests, stamps, and accents
    if (vibrance > 0 && sat >= 0.12) {
      const curLuma = 0.299 * r + 0.587 * g + 0.114 * b;
      // Adaptive vibrance: boosts muted colors more than already-neon colors
      const boost = 1 + vibrance * 0.58 * (1 - sat * 0.45);
      r = curLuma + (r - curLuma) * boost;
      g = curLuma + (g - curLuma) * boost;
      b = curLuma + (b - curLuma) * boost;
    }

    const cr = clamp255(r);
    const cg = clamp255(g);
    const cb = clamp255(b);
    data[i] = cr;
    data[i + 1] = cg;
    data[i + 2] = cb;

    if (lumaBuf) {
      lumaBuf[p] = 0.299 * cr + 0.587 * cg + 0.114 * cb;
    }
  }

  // Pass 2: Luminance-only 3x3 Gaussian Unsharp Mask (crisp edges, zero color halos)
  if (lumaBuf && sharpness > 0) {
    const amount = sharpness * 1.45;
    const noiseFloor = 3.5; // prevents amplifying subtle paper grain

    for (let y = 1; y < height - 1; y += 1) {
      const rowOffset = y * width;
      const prevRow = rowOffset - width;
      const nextRow = rowOffset + width;

      for (let x = 1; x < width - 1; x += 1) {
        const idx = rowOffset + x;
        const center = lumaBuf[idx];
        const blur =
          (lumaBuf[prevRow + x - 1] +
            lumaBuf[prevRow + x] * 2 +
            lumaBuf[prevRow + x + 1] +
            lumaBuf[rowOffset + x - 1] * 2 +
            center * 4 +
            lumaBuf[rowOffset + x + 1] * 2 +
            lumaBuf[nextRow + x - 1] +
            lumaBuf[nextRow + x] * 2 +
            lumaBuf[nextRow + x + 1]) *
          0.0625;

        const diff = center - blur;
        if (Math.abs(diff) <= noiseFloor) continue;

        // Clamp extreme overshoot to avoid white ringing halos around dark text
        const delta = Math.max(-75, Math.min(75, diff * amount));
        const px = idx * 4;
        data[px] = clamp255(data[px] + delta);
        data[px + 1] = clamp255(data[px + 1] + delta);
        data[px + 2] = clamp255(data[px + 2] + delta);
      }
    }
  }

  return data;
}

/**
 * Enhances an HTMLCanvasElement in place with crisp document/graphics restoration.
 */
export function enhanceCanvasInPlace(
  canvas: HTMLCanvasElement,
  settings: PageEnhanceSettings
): void {
  if (!isEnhancementActive(settings)) return;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || canvas.width < 2 || canvas.height < 2) return;

  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  enhanceImageDataPixels(imgData.data, canvas.width, canvas.height, settings);
  ctx.putImageData(imgData, 0, 0);
}

/**
 * Enhances raw PNG/JPEG image bytes into a crisp lossless PNG buffer
 * (with optional 2x super-resolution upscaling capped safely for browser RAM)
 * so Images -> PDF never loses graphics sharpness or text blackness.
 */
export async function enhanceImageBytesToCrispPng(
  bytes: Uint8Array,
  mimeType: 'image/png' | 'image/jpeg',
  settings: PageEnhanceSettings
): Promise<{ bytes: Uint8Array; mimeType: 'image/png' | 'image/jpeg'; widthPx: number; heightPx: number }> {
  if (!isEnhancementActive(settings)) {
    return { bytes, mimeType, widthPx: 0, heightPx: 0 };
  }

  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: mimeType });
  const url = URL.createObjectURL(blob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode image for HD enhancement.'));
      el.src = url;
    });

    const srcW = Math.max(1, img.naturalWidth);
    const srcH = Math.max(1, img.naturalHeight);
    const maxDim = Math.max(srcW, srcH);

    // Upscale low/medium-res scans & screenshots cleanly to ~2200-2600px print density
    let scale = 1;
    if (settings.upscale2x && maxDim < 2400) {
      scale = Math.min(2, 2400 / maxDim);
    }

    const outW = Math.max(1, Math.round(srcW * scale));
    const outH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('Canvas 2D context unavailable for HD enhancement.');
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, outW, outH);
    ctx.drawImage(img, 0, 0, outW, outH);

    enhanceCanvasInPlace(canvas, settings);

    const pngBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!pngBlob) {
      throw new Error('Failed to encode enhanced HD PNG.');
    }

    const pngBytes = new Uint8Array(await pngBlob.arrayBuffer());
    return {
      bytes: pngBytes,
      mimeType: 'image/png',
      widthPx: outW,
      heightPx: outH
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}
