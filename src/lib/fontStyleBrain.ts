import {
  enrichCrispInkHex,
  estimateInkAndBackgroundFromPixels,
  normalizeHexColor,
  rgb255ToHex,
  type PixelRect
} from './fontMatcher';
import type {
  BackgroundPatchMode,
  ExtendedFontFamily,
  FontEraCategory,
  StandardFontFamily,
  StyleBrainAnalysis
} from './types';

export interface FontCatalogEntry {
  id: ExtendedFontFamily;
  label: string;
  category: 'Modern Sans' | 'Classic & Old Serif' | 'Vintage & Mono';
  era: FontEraCategory;
  standardFallback: StandardFontFamily;
  cssStack: string;
  description: string;
}

export const EXTENDED_FONT_CATALOG: FontCatalogEntry[] = [
  {
    id: 'helvetica',
    label: 'Helvetica / Arial',
    category: 'Modern Sans',
    era: 'modern',
    standardFallback: 'helvetica',
    cssStack: 'Helvetica, Arial, -apple-system, BlinkMacSystemFont, sans-serif',
    description: 'Clean universal sans-serif for business docs & labels'
  },
  {
    id: 'inter',
    label: 'Inter (Modern UI)',
    category: 'Modern Sans',
    era: 'modern',
    standardFallback: 'helvetica',
    cssStack: '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    description: 'Sharp modern web/screenshot & app UI typography'
  },
  {
    id: 'montserrat',
    label: 'Montserrat (Geometric)',
    category: 'Modern Sans',
    era: 'modern',
    standardFallback: 'helvetica',
    cssStack: '"Montserrat", "Avenir Next", "Century Gothic", sans-serif',
    description: 'Bold geometric branding, posters, and modern banners'
  },
  {
    id: 'oswald',
    label: 'Oswald (Condensed)',
    category: 'Modern Sans',
    era: 'modern',
    standardFallback: 'helvetica',
    cssStack: '"Oswald", "Arial Narrow", Impact, sans-serif',
    description: 'Tall condensed headlines, thumbnails, and tight posters'
  },
  {
    id: 'times',
    label: 'Times New Roman',
    category: 'Classic & Old Serif',
    era: 'classic',
    standardFallback: 'times',
    cssStack: '"Times New Roman", Times, Georgia, serif',
    description: 'Standard legal, academic, voucher, and formal documents'
  },
  {
    id: 'georgia',
    label: 'Georgia (Warm Serif)',
    category: 'Classic & Old Serif',
    era: 'classic',
    standardFallback: 'times',
    cssStack: 'Georgia, "Times New Roman", serif',
    description: 'Sturdy, slightly wider classic serif for clear reading'
  },
  {
    id: 'garamond',
    label: 'EB Garamond (Old-Style)',
    category: 'Classic & Old Serif',
    era: 'vintage',
    standardFallback: 'times',
    cssStack: '"EB Garamond", Garamond, "Palatino Linotype", Georgia, serif',
    description: 'Old-style book, heritage, antique print & historical letter serif'
  },
  {
    id: 'baskerville',
    label: 'Libre Baskerville (Formal)',
    category: 'Classic & Old Serif',
    era: 'classic',
    standardFallback: 'times',
    cssStack: '"Libre Baskerville", Baskerville, "Times New Roman", serif',
    description: 'High-contrast traditional certificate, seal & newspaper print'
  },
  {
    id: 'playfair',
    label: 'Playfair Display (Editorial)',
    category: 'Classic & Old Serif',
    era: 'classic',
    standardFallback: 'times',
    cssStack: '"Playfair Display", Didot, "Bodoni MT", Georgia, serif',
    description: 'Luxury high-contrast magazine, invitation & hero headline serif'
  },
  {
    id: 'courier',
    label: 'Courier New (Typewriter)',
    category: 'Vintage & Mono',
    era: 'classic',
    standardFallback: 'courier',
    cssStack: '"Courier New", Courier, monospace',
    description: 'Fixed-width receipt, mechanical typewriter & tabular forms'
  },
  {
    id: 'typewriter',
    label: 'Special Elite (Vintage Ink)',
    category: 'Vintage & Mono',
    era: 'vintage',
    standardFallback: 'courier',
    cssStack: '"Special Elite", "Courier New", Courier, monospace',
    description: 'Authentic aged/inked vintage typewriter print texture'
  },
  {
    id: 'mono',
    label: 'JetBrains Mono (Code)',
    category: 'Vintage & Mono',
    era: 'modern',
    standardFallback: 'courier',
    cssStack: '"JetBrains Mono", ui-monospace, Consolas, Menlo, monospace',
    description: 'Modern clean monospace for receipts, IDs, and terminals'
  }
];

const CATALOG_MAP = new Map<ExtendedFontFamily, FontCatalogEntry>(
  EXTENDED_FONT_CATALOG.map((entry) => [entry.id, entry])
);

const uploadedCustomFonts = new Set<string>();

export function getCatalogEntry(family?: ExtendedFontFamily | StandardFontFamily): FontCatalogEntry {
  return CATALOG_MAP.get(family ?? 'helvetica') ?? EXTENDED_FONT_CATALOG[0];
}

export function toStandardFontFallback(family?: ExtendedFontFamily | StandardFontFamily): StandardFontFamily {
  return getCatalogEntry(family).standardFallback;
}

export function isExtendedFontOrStyledPatch(opts: {
  visualFontFamily?: ExtendedFontFamily;
  customFontName?: string;
  bgPatchMode?: BackgroundPatchMode;
  naturalSoftnessPx?: number;
  grainAmount?: number;
  inkOpacity?: number;
  fontWeight?: number;
}): boolean {
  if (opts.customFontName) return true;
  if (
    opts.visualFontFamily &&
    opts.visualFontFamily !== 'helvetica' &&
    opts.visualFontFamily !== 'times' &&
    opts.visualFontFamily !== 'courier'
  ) {
    return true;
  }
  if (opts.bgPatchMode && opts.bgPatchMode !== 'solid') return true;
  if ((opts.naturalSoftnessPx ?? 0) > 0.08) return true;
  if ((opts.grainAmount ?? 0) > 0.04) return true;
  if (opts.inkOpacity !== undefined && opts.inkOpacity < 0.96) return true;
  if (opts.fontWeight !== undefined && opts.fontWeight !== 400 && opts.fontWeight !== 700) return true;
  return false;
}

export function getResolvedCssFontStyle(opts: {
  fontFamily: StandardFontFamily;
  visualFontFamily?: ExtendedFontFamily;
  customFontName?: string;
  bold: boolean;
  italic: boolean;
  fontWeight?: number;
}): { fontFamily: string; fontWeight: number; fontStyle: 'normal' | 'italic' } {
  const entry = getCatalogEntry(opts.visualFontFamily ?? opts.fontFamily);
  const weight = opts.fontWeight ?? (opts.bold ? 700 : 400);
  const fontFamily = opts.customFontName
    ? `"${opts.customFontName.replace(/"/g, '')}", ${entry.cssStack}`
    : entry.cssStack;
  return {
    fontFamily,
    fontWeight: weight,
    fontStyle: opts.italic ? 'italic' : 'normal'
  };
}

/**
 * Loads a local user-provided TrueType/OpenType/WOFF font file directly in
 * browser memory via the native FontFace API (0 bytes uploaded).
 */
export async function registerLocalCustomFont(file: File): Promise<string> {
  const rawBase = file.name.replace(/\.(ttf|otf|woff2?|ttc)$/i, '').replace(/[^a-zA-Z0-9 _-]/g, ' ').trim();
  const safeName = rawBase || `CustomFont-${Date.now().toString(36)}`;
  const buffer = await file.arrayBuffer();
  const face = new FontFace(safeName, buffer);
  const loaded = await face.load();
  document.fonts.add(loaded);
  uploadedCustomFonts.add(safeName);
  return safeName;
}

export function listUploadedCustomFonts(): string[] {
  return Array.from(uploadedCustomFonts);
}

function parseHexRgb(hex: string): [number, number, number] {
  const norm = normalizeHexColor(hex, '#ffffff');
  return [
    parseInt(norm.slice(1, 3), 16),
    parseInt(norm.slice(3, 5), 16),
    parseInt(norm.slice(5, 7), 16)
  ];
}

function medianOf(arr: number[], fallback: number): number {
  if (arr.length === 0) return fallback;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

/**
 * Samples a horizontal perimeter strip above or below the text bounding box
 * to detect gradients and measure local paper/image texture variance.
 */
function sampleStripStats(
  data: Uint8ClampedArray,
  bufW: number,
  bufH: number,
  x0: number,
  x1: number,
  y0: number,
  y1: number
): { r: number; g: number; b: number; variance: number; count: number } {
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  const stepX = x1 - x0 > 96 ? Math.floor((x1 - x0) / 64) : 1;

  const cy0 = Math.max(0, Math.min(bufH - 1, y0));
  const cy1 = Math.max(cy0 + 1, Math.min(bufH, y1));
  const cx0 = Math.max(0, Math.min(bufW - 1, x0));
  const cx1 = Math.max(cx0 + 1, Math.min(bufW, x1));

  for (let y = cy0; y < cy1; y += 1) {
    for (let x = cx0; x < cx1; x += stepX) {
      const idx = (y * bufW + x) * 4;
      rs.push(data[idx]);
      gs.push(data[idx + 1]);
      bs.push(data[idx + 2]);
    }
  }

  if (rs.length === 0) return { r: 255, g: 255, b: 255, variance: 0, count: 0 };
  const mr = medianOf(rs, 255);
  const mg = medianOf(gs, 255);
  const mb = medianOf(bs, 255);

  let devSum = 0;
  for (let i = 0; i < rs.length; i += 1) {
    devSum += Math.abs(rs[i] - mr) + Math.abs(gs[i] - mg) + Math.abs(bs[i] - mb);
  }
  const variance = devSum / (rs.length * 3 * 255);
  return { r: mr, g: mg, b: mb, variance, count: rs.length };
}

/**
 * Pure Computer-Vision Typography & Color Style Brain.
 * Analyzes raw pixels inside a text region (and its immediate border) to extract:
 *  - Exact ink RGB color & contrast/fading opacity (old faded ink vs crisp print)
 *  - Background mode (solid, vertical gradient, or textured/aged paper)
 *  - True stroke thickness & font weight (300..800)
 *  - Shear-projection italic slant detection
 *  - Visual Serif vs Old-Style Serif vs Vintage Typewriter vs Modern Sans vs Condensed
 * Runs in <6ms completely inside browser memory (zero external APIs).
 */
export function inspectTextStyleFromPixels(
  data: Uint8ClampedArray,
  bufferWidth: number,
  bufferHeight: number,
  rect: PixelRect,
  options: {
    textHint?: string;
    rawFontHint?: string;
  } = {}
): StyleBrainAnalysis {
  const defaultAnalysis: StyleBrainAnalysis = {
    recommendedFont: 'helvetica',
    standardFallback: 'helvetica',
    fontLabel: 'Helvetica / Arial',
    era: 'modern',
    confidencePct: 72,
    summary: 'Clean sans-serif default',
    exactInkHex: '#1c1c1e',
    crispInkHex: '#000000',
    bgHex: '#ffffff',
    bgTopHex: '#ffffff',
    bgBottomHex: '#ffffff',
    bgPatchMode: 'solid',
    bgVariance: 0,
    isAgedPaper: false,
    bold: false,
    fontWeight: 400,
    italic: false,
    slantDeg: 0,
    inkOpacity: 1,
    naturalSoftnessPx: 0,
    grainAmount: 0,
    serifScore: 0,
    contrastScore: 1,
    monoScore: 0
  };

  if (bufferWidth < 4 || bufferHeight < 4 || data.length < bufferWidth * bufferHeight * 4) {
    return defaultAnalysis;
  }

  const x0 = Math.max(0, Math.min(bufferWidth - 2, Math.floor(rect.x)));
  const y0 = Math.max(0, Math.min(bufferHeight - 2, Math.floor(rect.y)));
  const x1 = Math.max(x0 + 2, Math.min(bufferWidth, Math.ceil(rect.x + rect.width)));
  const y1 = Math.max(y0 + 2, Math.min(bufferHeight, Math.ceil(rect.y + rect.height)));
  const w = x1 - x0;
  const h = y1 - y0;

  // 1. Sample exact ink & background via histogram + horizontal flanks
  const baseSample = estimateInkAndBackgroundFromPixels(data, bufferWidth, bufferHeight, {
    x: x0,
    y: y0,
    width: w,
    height: h
  });

  const exactInkHex = baseSample.inkHex;
  const crispInkHex = enrichCrispInkHex(exactInkHex, baseSample.bgHex);
  const [bgR, bgG, bgB] = parseHexRgb(baseSample.bgHex);
  const [inkR, inkG, inkB] = parseHexRgb(exactInkHex);

  // 2. Sample top & bottom edge strips to detect gradients and textured/aged paper
  const bandH = Math.max(2, Math.min(5, Math.round(h * 0.14)));
  const topStrip = sampleStripStats(data, bufferWidth, bufferHeight, x0, x1, y0 - bandH, y0);
  const botStrip = sampleStripStats(data, bufferWidth, bufferHeight, x0, x1, y1, y1 + bandH);
  const bgVariance = Number(((topStrip.variance + botStrip.variance) / 2).toFixed(4));

  const topToBgDist = Math.hypot(topStrip.r - bgR, topStrip.g - bgG, topStrip.b - bgB);
  const botToBgDist = Math.hypot(botStrip.r - bgR, botStrip.g - bgG, botStrip.b - bgB);
  const gradDist = Math.hypot(topStrip.r - botStrip.r, topStrip.g - botStrip.g, topStrip.b - botStrip.b);

  // Only treat top/bottom strips as true background gradient if neither strip hit a dark border line
  const stripsAreBackground = topToBgDist < 42 && botToBgDist < 42;
  const bgTopHex = stripsAreBackground ? rgb255ToHex(topStrip.r, topStrip.g, topStrip.b) : baseSample.bgHex;
  const bgBottomHex = stripsAreBackground ? rgb255ToHex(botStrip.r, botStrip.g, botStrip.b) : baseSample.bgHex;

  const isGradient = stripsAreBackground && gradDist >= 11;
  const bgLuma = 0.299 * bgR + 0.587 * bgG + 0.114 * bgB;
  const isAgedPaper = bgLuma > 160 && bgLuma < 248 && bgR - bgB >= 10 && (bgVariance >= 0.011 || bgR - bgB >= 18);
  const isTextured = bgVariance >= 0.011 || isAgedPaper;

  const bgPatchMode: BackgroundPatchMode = isTextured
    ? 'smart-blend'
    : isGradient
      ? 'gradient'
      : 'solid';

  // 3. Build binary ink mask & tight glyph bounds
  const inkDist = Math.hypot(inkR - bgR, inkG - bgG, inkB - bgB);
  const thresh = Math.max(28, Math.min(95, inkDist * 0.42));
  const threshSq = thresh * thresh;

  // Cap analysis grid cleanly for speed (<3ms even on 4K images)
  const step = Math.max(1, Math.floor(Math.max(w / 240, h / 72)));
  const gw = Math.max(2, Math.ceil(w / step));
  const gh = Math.max(2, Math.ceil(h / step));
  const mask = new Uint8Array(gw * gh);

  let inkCount = 0;
  let edgeSoftCount = 0;
  let minGy = gh;
  let maxGy = 0;
  let minGx = gw;
  let maxGx = 0;

  for (let gy = 0; gy < gh; gy += 1) {
    const py = Math.min(bufferHeight - 1, y0 + gy * step);
    const rowOff = gy * gw;
    for (let gx = 0; gx < gw; gx += 1) {
      const px = Math.min(bufferWidth - 1, x0 + gx * step);
      const idx = (py * bufferWidth + px) * 4;
      const dr = data[idx] - bgR;
      const dg = data[idx + 1] - bgG;
      const db = data[idx + 2] - bgB;
      const dSq = dr * dr + dg * dg + db * db;
      if (dSq >= threshSq) {
        mask[rowOff + gx] = 1;
        inkCount += 1;
        if (gy < minGy) minGy = gy;
        if (gy > maxGy) maxGy = gy;
        if (gx < minGx) minGx = gx;
        if (gx > maxGx) maxGx = gx;
      } else if (dSq >= threshSq * 0.25) {
        edgeSoftCount += 1;
      }
    }
  }

  if (inkCount < 8 || maxGy <= minGy + 1 || maxGx <= minGx + 1) {
    return {
      ...defaultAnalysis,
      exactInkHex,
      crispInkHex,
      bgHex: baseSample.bgHex,
      bgTopHex,
      bgBottomHex,
      bgPatchMode,
      bgVariance,
      isAgedPaper
    };
  }

  const tightW = maxGx - minGx + 1;
  const tightH = maxGy - minGy + 1;
  const fillRatio = inkCount / Math.max(1, tightW * tightH);

  // 4. Horizontal & Vertical Stroke Run-Lengths (weight + stroke contrast)
  const hRuns: number[] = [];
  const vRuns: number[] = [];
  const topBotHRuns: number[] = [];
  const midHRuns: number[] = [];

  const topBandEnd = minGy + Math.max(1, Math.floor(tightH * 0.2));
  const botBandStart = maxGy - Math.max(1, Math.floor(tightH * 0.2));
  const midBandStart = minGy + Math.floor(tightH * 0.34);
  const midBandEnd = minGy + Math.ceil(tightH * 0.66);

  let topBotInk = 0;
  let topBotArea = 0;
  let midInk = 0;
  let midArea = 0;

  for (let gy = minGy; gy <= maxGy; gy += 1) {
    const rowOff = gy * gw;
    const inTopBot = gy <= topBandEnd || gy >= botBandStart;
    const inMid = gy >= midBandStart && gy <= midBandEnd;
    let run = 0;
    for (let gx = minGx; gx <= maxGx + 1; gx += 1) {
      const on = gx <= maxGx ? mask[rowOff + gx] === 1 : false;
      if (gx <= maxGx) {
        if (inTopBot) {
          topBotArea += 1;
          if (on) topBotInk += 1;
        }
        if (inMid) {
          midArea += 1;
          if (on) midInk += 1;
        }
      }
      if (on) {
        run += 1;
      } else if (run > 0) {
        hRuns.push(run);
        if (inTopBot) topBotHRuns.push(run);
        if (inMid) midHRuns.push(run);
        run = 0;
      }
    }
  }

  for (let gx = minGx; gx <= maxGx; gx += 1) {
    let run = 0;
    for (let gy = minGy; gy <= maxGy + 1; gy += 1) {
      const on = gy <= maxGy ? mask[gy * gw + gx] === 1 : false;
      if (on) {
        run += 1;
      } else if (run > 0) {
        vRuns.push(run);
        run = 0;
      }
    }
  }

  const medHRun = medianOf(hRuns, 2);
  const medVRun = medianOf(vRuns, 2);
  const strokeThicknessRatio = medHRun / Math.max(4, tightH);

  // Determine exact numeric CSS fontWeight (300..800)
  let fontWeight = 400;
  if (strokeThicknessRatio >= 0.24 || fillRatio >= 0.44) {
    fontWeight = 800;
  } else if (strokeThicknessRatio >= 0.175 || fillRatio >= 0.34) {
    fontWeight = 700;
  } else if (strokeThicknessRatio >= 0.145 || fillRatio >= 0.29) {
    fontWeight = 600;
  } else if (strokeThicknessRatio <= 0.085 && fillRatio <= 0.17) {
    fontWeight = 300;
  }
  const bold = fontWeight >= 600;

  // 5. Shear-Projection Italic Slant Detector (-12 deg to +15 deg)
  const testAngles = [-10, 0, 8, 13];
  const angleEnergies: Array<{ deg: number; energy: number }> = [];
  for (const deg of testAngles) {
    const tanA = Math.tan((deg * Math.PI) / 180);
    const colBins = new Map<number, number>();
    for (let gy = minGy; gy <= maxGy; gy += 1) {
      const rowOff = gy * gw;
      const dy = maxGy - gy; // anchor at baseline
      const shift = Math.round(dy * tanA);
      for (let gx = minGx; gx <= maxGx; gx += 1) {
        if (mask[rowOff + gx] === 1) {
          const bx = gx - shift;
          colBins.set(bx, (colBins.get(bx) ?? 0) + 1);
        }
      }
    }
    let energy = 0;
    for (const c of colBins.values()) energy += c * c;
    angleEnergies.push({ deg, energy });
  }
  const zeroEnergy = angleEnergies.find((a) => a.deg === 0)?.energy ?? 1;
  const bestPos = angleEnergies
    .filter((a) => a.deg > 0)
    .sort((a, b) => b.energy - a.energy)[0];
  const rawHint = `${options.rawFontHint || ''}`.toLowerCase();
  const italicByPixels = Boolean(bestPos && bestPos.energy > zeroEnergy * 1.11 && tightH >= 10);
  const italic = italicByPixels || /italic|oblique/i.test(rawHint);
  const slantDeg = italic ? bestPos?.deg ?? 11 : 0;

  // 6. Visual Serif / Stroke Contrast / Monospace Periodicity Scoring
  const topBotDensity = topBotInk / Math.max(1, topBotArea);
  const midDensity = midInk / Math.max(1, midArea);
  const topBotRunMed = medianOf(topBotHRuns, medHRun);
  const midRunMed = medianOf(midHRuns, medHRun);

  // Serif letters flare horizontally at cap-top & baseline relative to middle stems
  const densityFlare = topBotDensity / Math.max(0.05, midDensity);
  const runFlare = topBotRunMed / Math.max(1, midRunMed);
  const serifScore = Number(((densityFlare * 0.55 + runFlare * 0.45) - 1.0).toFixed(2));

  // Stroke contrast (vertical stems vs thin horizontal crossbars)
  const contrastScore = Number((medVRun / Math.max(1, medHRun)).toFixed(2));

  // Monospace character-cell pitch regularity from connected vertical projections
  const colCounts = new Uint16Array(tightW);
  for (let gx = 0; gx < tightW; gx += 1) {
    let sum = 0;
    for (let gy = minGy; gy <= maxGy; gy += 1) {
      sum += mask[gy * gw + (minGx + gx)];
    }
    colCounts[gx] = sum;
  }
  const charSpans: number[] = [];
  let inChar = false;
  let charStart = 0;
  for (let gx = 0; gx <= tightW; gx += 1) {
    const active = gx < tightW && colCounts[gx] > 0;
    if (active && !inChar) {
      inChar = true;
      charStart = gx;
    } else if (!active && inChar) {
      inChar = false;
      const span = gx - charStart;
      if (span >= 2) charSpans.push(span);
    }
  }
  let monoScore = 0;
  if (charSpans.length >= 4) {
    const avgSpan = charSpans.reduce((a, b) => a + b, 0) / charSpans.length;
    const stdSpan = Math.sqrt(
      charSpans.reduce((a, b) => a + (b - avgSpan) * (b - avgSpan), 0) / charSpans.length
    );
    const cv = stdSpan / Math.max(1, avgSpan);
    // Low coefficient of variation across >=4 glyph widths indicates monospace / typewriter pitch
    monoScore = Number(Math.max(0, Math.min(1, (0.36 - cv) / 0.28)).toFixed(2));
  }

  // Condensed proportion check (tall narrow uppercase headline characters)
  const textHint = (options.textHint || '').trim();
  const avgGlyphAspect =
    charSpans.length >= 3
      ? tightH / Math.max(2, medianOf(charSpans, tightH * 0.6))
      : textHint.length >= 3
        ? (tightH * textHint.length) / Math.max(4, tightW)
        : 1.5;

  // 7. Softness / Vintage Blend estimation (so edits melt cleanly into old/blurry photos)
  const softRatio = edgeSoftCount / Math.max(1, inkCount);
  const naturalSoftnessPx = Number(
    Math.max(0, Math.min(0.85, (softRatio - 0.55) * 0.45 + (isAgedPaper ? 0.18 : 0))).toFixed(2)
  );
  const grainAmount = Number(
    Math.max(0, Math.min(0.45, bgVariance * 5.2 + (isAgedPaper ? 0.08 : 0))).toFixed(2)
  );
  const inkOpacity = Number(
    Math.max(0.76, Math.min(1, 0.72 + Math.min(1, inkDist / 210) * 0.28)).toFixed(2)
  );

  // 8. Final Decision Engine — Pick the best Old, Vintage, Classic, or Modern font!
  let recommendedFont: ExtendedFontFamily = 'helvetica';
  let confidencePct = 82;
  let reason = 'Uniform modern sans-serif stems';

  const combinedText = `${rawHint} ${textHint}`;
  const isFormalContext =
    /certificate|university|college|voucher|diploma|memorandum|agreement|hereto|affidavit|receipt|invoice/i.test(
      combinedText
    );
  const isCodeOrReceiptContext = /#[0-9]{3,}|[0-9]{2}:[0-9]{2}|total\s*:|sku|ref\s*#/i.test(textHint);

  if (/garamond|palatino|caslon/i.test(rawHint)) {
    recommendedFont = 'garamond';
    confidencePct = 94;
    reason = 'Old-style serif font metadata match';
  } else if (/baskerville/i.test(rawHint)) {
    recommendedFont = 'baskerville';
    confidencePct = 94;
    reason = 'Traditional Baskerville serif match';
  } else if (/georgia/i.test(rawHint)) {
    recommendedFont = 'georgia';
    confidencePct = 94;
    reason = 'Classic Georgia serif match';
  } else if (/playfair|didot|bodoni/i.test(rawHint)) {
    recommendedFont = 'playfair';
    confidencePct = 93;
    reason = 'High-contrast editorial serif match';
  } else if (/courier|mono|consolas|typewriter/i.test(rawHint)) {
    recommendedFont = isAgedPaper ? 'typewriter' : 'courier';
    confidencePct = 92;
    reason = isAgedPaper ? 'Vintage typewriter pitch match' : 'Monospace pitch match';
  } else if (
    monoScore >= 0.78 &&
    (isCodeOrReceiptContext || (serifScore >= 0.1 && serifScore <= 0.32 && isAgedPaper))
  ) {
    recommendedFont = isAgedPaper || grainAmount > 0.14 ? 'typewriter' : 'courier';
    confidencePct = Math.round(78 + monoScore * 16);
    reason =
      recommendedFont === 'typewriter'
        ? 'Regular fixed-width pitch + vintage paper grain'
        : 'Uniform fixed-width character spacing detected';
  } else if (serifScore >= 0.17 || (serifScore >= 0.08 && (isAgedPaper || isFormalContext))) {
    if (isAgedPaper && contrastScore >= 1.25) {
      recommendedFont = 'garamond';
      confidencePct = 89;
      reason = 'Aged paper + high-contrast flared serifs (Old-Style)';
    } else if (contrastScore >= 1.55 && bold) {
      recommendedFont = 'playfair';
      confidencePct = 87;
      reason = 'High vertical/horizontal stroke contrast editorial serif';
    } else if (contrastScore >= 1.28) {
      recommendedFont = isFormalContext ? 'baskerville' : 'times';
      confidencePct = 88;
      reason = 'Sharp formal serifs with pronounced stroke contrast';
    } else {
      recommendedFont = isAgedPaper ? 'garamond' : 'georgia';
      confidencePct = 85;
      reason = isAgedPaper
        ? 'Warm classic serif matched to vintage scan'
        : 'Sturdy flared serif terminals';
    }
  } else if (avgGlyphAspect >= 2.15 && bold && textHint === textHint.toUpperCase() && textHint.length >= 3) {
    recommendedFont = 'oswald';
    confidencePct = 84;
    reason = 'Tall condensed bold uppercase headline proportions';
  } else if (bold && fillRatio >= 0.34 && avgGlyphAspect <= 1.38) {
    recommendedFont = 'montserrat';
    confidencePct = 84;
    reason = 'Wide geometric sans-serif bold strokes';
  } else if (bgVariance < 0.014 && !isAgedPaper) {
    recommendedFont = 'inter';
    confidencePct = 86;
    reason = 'Crisp digital sans-serif on clean background';
  } else {
    recommendedFont = 'helvetica';
    confidencePct = 83;
    reason = 'Balanced classic sans-serif strokes';
  }

  const entry = getCatalogEntry(recommendedFont);
  const era: FontEraCategory = isAgedPaper ? 'vintage' : entry.era;
  const weightTag = fontWeight >= 700 ? 'Bold' : fontWeight >= 600 ? 'SemiBold' : fontWeight <= 300 ? 'Light' : 'Regular';
  const styleTag = italic ? ' Italic' : '';
  const summary = `${entry.label} (${weightTag}${styleTag}) · ${reason}`;

  return {
    recommendedFont,
    standardFallback: entry.standardFallback,
    fontLabel: entry.label,
    era,
    confidencePct,
    summary,
    exactInkHex,
    crispInkHex,
    bgHex: baseSample.bgHex,
    bgTopHex,
    bgBottomHex,
    bgPatchMode,
    bgVariance,
    isAgedPaper,
    bold,
    fontWeight,
    italic,
    slantDeg,
    inkOpacity,
    naturalSoftnessPx,
    grainAmount,
    serifScore,
    contrastScore,
    monoScore
  };
}

/**
 * Convenience wrapper to run the Visual Font & Color Brain directly on a
 * rendered HTMLCanvasElement viewport rectangle.
 */
export function inspectTextStyleFromCanvas(
  ctx: CanvasRenderingContext2D | null,
  rect: PixelRect,
  dpr = 1,
  options: { textHint?: string; rawFontHint?: string } = {}
): StyleBrainAnalysis {
  if (!ctx) {
    return inspectTextStyleFromPixels(new Uint8ClampedArray(0), 0, 0, rect, options);
  }
  const cw = ctx.canvas.width;
  const ch = ctx.canvas.height;
  const pad = Math.max(4, Math.round(6 * dpr));
  const sx = Math.max(0, Math.floor(rect.x * dpr) - pad);
  const sy = Math.max(0, Math.floor(rect.y * dpr) - pad);
  const ex = Math.min(cw, Math.ceil((rect.x + rect.width) * dpr) + pad);
  const ey = Math.min(ch, Math.ceil((rect.y + rect.height) * dpr) + pad);
  const sw = ex - sx;
  const sh = ey - sy;

  if (sw < 4 || sh < 4) {
    return inspectTextStyleFromPixels(new Uint8ClampedArray(0), 0, 0, rect, options);
  }

  try {
    const imgData = ctx.getImageData(sx, sy, sw, sh);
    return inspectTextStyleFromPixels(
      imgData.data,
      sw,
      sh,
      {
        x: Math.max(0, Math.floor(rect.x * dpr) - sx),
        y: Math.max(0, Math.floor(rect.y * dpr) - sy),
        width: Math.max(2, Math.ceil(rect.width * dpr)),
        height: Math.max(2, Math.ceil(rect.height * dpr))
      },
      options
    );
  } catch {
    return inspectTextStyleFromPixels(new Uint8ClampedArray(0), 0, 0, rect, options);
  }
}
