<p align="center">

![LocalPDF — Free In-Browser PDF Editor](./assets/localpdf-preview.png)

  <img src="assets/banner.svg" alt="localpdf — client-side browser PDF editor" width="100%" />
</p>

# localpdf — In-Browser PDF & Image Text Editor, Visual Font Brain, HD Enhancer & Invoice Studio

**Live App (100% browser-local, zero uploads, zero paywalls):** https://xity4uu-a11y.github.io/localpdf/

`localpdf` is a complete, zero-upload PDF & Image document studio running entirely inside your browser tab (`PDF.js`, `pdf-lib`, pure client-side CV Font Brain, and local WASM `Tesseract.js`). Open any **PDF** or **JPG/PNG/WebP image directly** without converting first, let the **Visual Font & Color Style Brain** inspect old, vintage, classic, or modern fonts + exact ink colors + paper grain/gradients, edit text seamlessly in place, export back as an **HD Image (PNG/JPG)** or **PDF**, build custom-sized clean PDFs, generate multi-currency GST/VAT invoices & quotations, and place editable stamps or signatures — with **0 bytes uploaded**, **zero accounts**, and **zero watermarks**.

## Walkthrough

<p align="center">
  <img src="assets/demo-pdf-edit.svg" alt="Animated walkthrough of localpdf detecting Helvetica Bold 18pt, replacing text inline, swapping a header logo, and downloading locally with 0 bytes uploaded" width="100%" />
</p>

> Want to record your own screencast GIF? Drop a `demo.gif` into `assets/demo.gif` and swap the image path above from `assets/demo-pdf-edit.svg` to `assets/demo.gif`.

## What Actually Works

- **Direct Image Text Editing (No PDF Conversion Needed):** Click **Edit Image Text (JPG/PNG)** or drag-and-drop any image straight onto the workspace to edit text directly on the photo/scan/certificate. Export back seamlessly as a lossless **HD PNG**, **High-Quality JPG**, or **PDF** via the pinned top-right Download split button (always visible with zero toolbar scrolling).
- **Visual Font & Color Style Brain (Old, Vintage & Modern Fonts):** A pure client-side pixel-buffer CV engine (`src/lib/fontStyleBrain.ts`) inspects every detected or dragged text block for exact ink color (preserving vintage crimson, sepia, navy, or colored ink), stroke weight (`300`–`800`), italic shear angle, serif flare & contrast, monospace pitch, and background texture/gradient (`solid`, `gradient`, or `smart-blend` paper grain). Choose from **12 curated fonts** (modern sans, editorial serif, vintage typewriter `Special Elite`, `EB Garamond`, `Playfair Display`, `Oswald`, `Montserrat`, `JetBrains Mono`) or upload your own local **`.TTF` / `.OTF` / `.WOFF2`** font file for a 1:1 visual match.
- **Fast Local OCR & Instant Drag-to-Inspect (~2.5–3× Faster):** Pre-warmed local WASM OCR scans full pages faster, and dragging a box over any single word or line in **Edit Text** mode runs cropped instant region OCR + Font Style Brain analysis in ~150–350 ms.
- **Built-in Invoice & Quotation Studio (`Invoice`):** Generate crisp 100% vector **Invoices**, **Quotations** (with 1-click *Convert to Invoice*), **Proforma Invoices**, and **Payment Receipts** across 4 executive templates (`Swiss Minimal`, `Executive Serif`, `Modern Agency`, `Retail / GST Bill`). Includes 10 currencies (`PKR`, `USD`, `EUR`, `GBP`, `AED`, `SAR`, `INR`, `CAD`, `AUD`, `SGD`), flexible tax modes (`No Tax`, `Single GST/VAT`, `Split CGST+SGST`, `Per-Item Tax %`), discounts, shipping, deposit/balance tracking, automatic **Amount in Words**, logo upload, status stamps (`PAID`, `DRAFT`, `QUOTE`, `OVERDUE`), auto multi-page pagination, local browser business profile presets, and 1-click **Open in Editor** to sign or stamp immediately.
- **Create Clean PDF from Scratch (`Clean PDF`):** Generate fresh 100% vector PDFs with custom page sizes (`A4`, `US Letter`, `US Legal`, `A5`, `Square`, `Business Card`, or exact custom width × height in `mm`/`in`/`px`/`pt`), portrait or landscape orientation, paper colors, crisp vector frames (`Top Bar`, `Thin Border`, `Double Official Frame`), brand logo upload & positioning, starter layouts (`Blank Clean`, `Letterhead`, `Certificate`, `Notice`), and full font styling (`Modern Sans`, `Classic Serif`, `Executive Caps`, `Editorial Italic`, `Technical Mono`, bold, italic, underline, ALL CAPS, tracking, and left/center/right alignment).
- **Images → PDF Converter with Lossless HD Graphics (JPG / PNG / WebP → PDF):** Drop or select multiple images, reorder pages, rotate individual images 90°, choose page size (`A4 Portrait`, `A4 Landscape`, `US Letter`, or `Fit Page to Image`), margins, and **Graphics & Ink Quality** (`Crisp Document HD`, `Ultra Sharp Print 2x`, `Vivid Color HD`, or `Original`), plus optional **Auto-Scan Text (Local OCR)** when opening directly in the editor — 100% locally in browser memory.
- **Edit Scanned & Image-Based PDFs (Local Browser OCR + Drag-to-Edit):** When opening an image-converted or scanned PDF with 0 native text blocks, run **Scan Text (Local OCR)** (WebAssembly Tesseract.js inside your browser — zero bytes uploaded) to turn multi-column forms, vouchers, and scans into clickable, font-size-, bold-, and crisp-ink-matched editable fields. You can also **drag a box anywhere in Edit Text mode** to immediately replace any custom text region with auto-sampled background and deep ink color.
- **HD Document & Graphics Enhancer (Print-Sharp Output):** Restore faded, dull, or gray scanned pages with 1-click presets (`Crisp Document HD`, `Ultra Sharp Print 2x`, `Vivid Color`) and fine sliders for **Text & Edge Sharpness (luminance Unsharp Mask)**, **Deep Ink & Contrast**, **Clean White Paper**, and **Logo & Color Richness** (preserving vibrant colored logos, crests, and stamps). Enhanced pages export as lossless print-grade PNGs with all vector text edits, stamps, and signatures drawn sharply on top.
- **Same-font text replacement:** Uses `pdfjs-dist` to read each text block's coordinates, PostScript/TrueType font descriptor, and size (`pt`), then maps embedded subset names (like `ABCDEF+Arial-BoldMT`, `TimesNewRomanPS-ItalicMT`, `Georgia`, `CourierNew`, `Inter`, `JetBrainsMono`) to the closest PDF standard family (`Helvetica`, `Times`, `Courier`) plus bold/italic weight. It also samples the rendered page canvas around the bounding box to match the underlying background color and ink color automatically.
- **Add new text anywhere:** Click anywhere on a page to place single- or multi-line text with family, bold/italic, size, color, and drag-to-reposition.
- **Editable, swappable & removable Stamps:** Add crisp vector rubber stamps (`APPROVED`, `PAID`, `CONFIDENTIAL`, `DRAFT`, `VOID`, `URGENT`, `VERIFIED`, `FINAL`, `RECEIVED`, `COPY`, or any custom text + optional date/subtitle) or upload a custom PNG/JPG/WebP company seal. Drag to move, resize from corners, live-edit text/style/color/tilt/opacity in the Inspector, swap in one click, cover an old baked-in stamp with solid backing, or remove cleanly (`Delete` / trash icon).
- **Two-click logo & image replacement:** Drop in a local PNG, JPEG, or WebP, drag and corner-resize with aspect-ratio lock, and keep **Cover underlying logo** checked to paint a clean opaque backing right behind your new mark.
- **Whiteout & shapes:** Drag to cover outdated dates, prices, borders, or notes with a sampled or custom cover box, bordered rectangle, or horizontal rule.
- **Upgraded Signature studio (Draw, Type, or Upload + Edit/Replace/Remove):** Draw freehand strokes, type an italic signature, or upload a scanned PNG/JPG/WebP signature image. Double-click or use the Inspector anytime to edit text/color/opacity, redraw or swap the signature, cover an underlying signature, or delete it.
- **Page organizer & PDF merger:** Reorder pages, rotate 90 degrees, delete pages, insert blank pages, or merge another local PDF into your current file.
- **Undo / Redo & built-in sample PDF:** Full `Ctrl+Z` / `Ctrl+Y` history stack, plus a built-in **Open Sample Invoice & Resume PDF** button generated locally via `pdf-lib` so you can try every tool immediately without searching for a test file.
- **Community presets (`plugins/`):** Five validated JSON preset packs for invoices, resumes, workshop/event certificates, approval stamps, and PDF packet merges.

## Good Fit For

- Updating dates, totals, contact details, or company logos on your own invoices and proposals
- Fixing a typo or adding a new role on an exported resume PDF
- Personalizing workshop, course, or event templates
- Adding a signature to a freelance agreement or handout
- Combining a cover letter, resume, and portfolio PDF into one file before sending

## Honest Limitations

Because `localpdf` stays lightweight and 100% browser-local:

1. **Font matching uses 12 curated modern, classic & vintage web/PDF fonts plus custom `.TTF`/`.OTF`/`.WOFF2` uploads.** Standard PDF fonts (`Helvetica`, `Times`, `Courier`) export as crisp vector text, while extended/vintage/custom fonts and smart-blend paper grain patches render as 4× Retina patches so the downloaded PNG, JPG, or PDF looks identical to the preview.
2. **Scanned image-only PDFs** rely on browser-side WASM OCR (`tesseract.js`) to detect editable text boxes (English language model loads once into browser cache; your document never leaves your browser). For unusual stylized text or handwriting, simply drag a box over the area in **Edit Text** mode to edit manually.
3. **Password-protected PDFs** with open-passwords cannot be decrypted automatically.

## Run Locally

Requires Node.js 20+.

```bash
git clone https://github.com/xity4uu-a11y/localpdf.git
cd localpdf
npm install
npm run dev
```

Open the local URL Vite prints (typically `http://localhost:5173`). You can disconnect from Wi-Fi after loading the page — the PDF.js worker is bundled locally with zero external CDN requests.

## Verification & Tests

```bash
npm run validate-plugins   # Validates all JSON preset manifests against plugins/schema.json
npm run typecheck          # Strict TypeScript check (tsc --noEmit)
npm test                   # Vitest suite against real pdf-lib generated & exported PDFs
npm run build              # Production static bundle in dist/
```

## Deploy Static (Zero Backend Needed)

`vite.config.ts` sets `base: './'` and bundles the PDF.js worker as a local static asset, so `dist/` runs anywhere static files are served:

- **GitHub Pages / Cloudflare Pages / Netlify / Vercel:** Run `npm run build` and publish the `dist/` directory.
- **Self-hosted Docker (nginx with strict local-only CSP):**

```bash
docker build -t localpdf .
docker run --rm -p 8080:80 localpdf
```

## Architecture Overview

```text
localpdf/
├── src/
│   ├── lib/
│   │   ├── fontStyleBrain.ts # Pure client-side CV pixel analyzer (old/vintage/modern fonts, exact ink, gradient/paper grain)
│   │   ├── imageExporter.ts  # Direct HD PNG / JPG exporter & 4x Retina extended-font patch renderer
│   │   ├── fontMatcher.ts    # Subset-prefix stripping, font family/weight mapping, canvas color sampling
│   │   ├── ocrEngine.ts      # Pre-warmed local WASM Tesseract.js + instant cropped-region OCR
│   │   ├── imageToPdf.ts     # Client-side multi-image (JPG/PNG/WebP) -> PDF engine with rotation & page sizing
│   │   ├── pdfInspector.ts   # Offline pdfjs-dist worker setup, HiDPI rendering, baseline text merging
│   │   ├── pdfEditor.ts      # Non-destructive pdf-lib export engine (text, logos, stamps, whiteout, signatures, merge)
│   │   ├── samplePdf.ts      # Built-in 2-page sample PDF + pure-TS PNG encoder
│   │   ├── presets.ts        # Bundled plugin loader & font alias collector
│   │   └── types.ts          # Shared TypeScript domain models
│   ├── components/           # Toolbar, PageSidebar, PdfWorkspace, InspectorPanel, ImageToPdfModal, StampModal, SignatureModal
│   └── styles/app.css        # Light & dark design tokens
├── plugins/                  # JSON Schema + 5 bundled typography/template/workflow presets
├── scripts/
│   └── validate-plugins.mjs  # Schema validator for community plugin manifests
├── tests/
│   └── pdfEditor.test.ts     # Real PDF generation, edit application, re-load & plugin tests
└── assets/                   # Minimalist banner and animated walkthrough SVG
```

## Contributing

Contributions — especially new typography presets in `plugins/`, better font-alias rules, keyboard ergonomics, and browser PDF edge-case fixes — are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT — see [LICENSE](LICENSE).
