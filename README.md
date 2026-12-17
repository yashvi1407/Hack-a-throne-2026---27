# Identity Shield AI

AI-assisted identity and travel document screening prototype featuring four integrated verification modules, an explainable configurable risk engine, SQLite audit persistence, and downloadable PDF/JSON reports.

> **Runtime Note:** Because this workspace runs Node.js (React + Vite + Express on port 3000) rather than Python/Streamlit, the live application is implemented as a modular TypeScript full-stack web app with **real SQLite** (`better-sqlite3`), **real server-side pixel forensics** (`sharp` + `exifr`), **real PDF generation** (`pdf-lib`), and **server-side Gemini vision** (`gemini-4-hydrogen` via `@google/genai` Interactions API with `store: false`).

## Modules

1. **OCR Extraction (`server/modules/ocrExtraction.ts`)** — Applies EXIF auto-orientation, contrast normalization, grayscale conversion, and sharpening, then extracts structured fields for Passports, Visas, National Identity Cards, Driving Licences, and Travel Permits into an editable form with re-validation.
2. **Document Validation (`server/modules/documentValidation.ts`)** — Deterministic checks for required fields, ISO calendar dates, DOB plausibility, expiry status (with configurable warning window), configurable document number formats, ICAO 9303 weighted 7-3-1 MRZ check digits + visual cross-check, and visa stay/entry consistency.
3. **Document Tampering Detection (`server/modules/imageForensics.ts` & `server/modules/aiVisionChecks.ts`)** — Separates heuristic pixel forensics (Error Level Analysis Q=90 heatmap, robust z-score hotspot detection, Laplacian sharpness, tiled noise variance, portrait perimeter gradient ratio, vivid stamp ink segmentation, EXIF/XMP/PNG software metadata inspection) from assistive AI visual inspection.
4. **Face Verification (`server/modules/aiVisionChecks.ts`)** — Detects face counts and quality across the document portrait (or live/uploaded reference photo), flags missing/multiple/poor-quality faces as `Inconclusive`, and computes an estimated similarity score against a configurable cutoff.
5. **Explainable Risk Assessment (`server/modules/riskAssessment.ts`)** — Configurable rule-based 0–100 score (`Low` 0–30, `Medium` 31–60, `High` 61–100) showing exact contributing factors and evidence types without treating missing evidence as proof of fraud. Includes a human officer review workflow.

## Folder Structure

```text
├── server.ts                          # Express API server & Vite/static host (port 3000)
├── database/schema.sql                # SQLite schema (screening_records, screening_logs, system_config)
├── shared/types.ts                    # Shared domain types, defaults, and synthetic specimen catalog
├── server/
│   ├── database/db.ts                 # Parameterized SQLite queries & auto-initialization
│   ├── modules/
│   │   ├── ocrExtraction.ts           # Module 1: OCR extraction
│   │   ├── documentValidation.ts      # Module 2: Rule & MRZ validation
│   │   ├── imageForensics.ts          # Module 3: ELA, noise, stamp & metadata forensics
│   │   ├── aiVisionChecks.ts          # Module 3 AI review & Module 4 face verification
│   │   └── riskAssessment.ts          # Configurable rule-based scoring engine
│   └── utils/
│       ├── geminiClient.ts            # Server-only @google/genai helper (store: false)
│       ├── imageProcessing.ts         # MIME/magic-byte validation, preprocessing, portrait crop
│       ├── ephemeralStore.ts          # Bounded RAM-only preview store (never written to disk)
│       ├── reportGenerator.ts         # Binary PDF dossier generator (pdf-lib)
│       └── specimenGenerator.ts       # Dynamic synthetic test specimen builder
└── src/
    ├── App.tsx                        # Responsive workspace shell
    ├── lib/api.ts                     # Typed API client
    └── components/                    # Dashboard, Upload, OCR, Verification, Risk, History, Reports
```

## Local Setup & Execution (Windows PowerShell)

```powershell
# 1. Install dependencies (Node.js 22+ recommended)
npm install

# 2. Configure environment variable
Copy-Item .env.example .env
# Edit .env and set GEMINI_API_KEY="your-key"

# 3. Run in development (auto-initializes data/identity_shield.db on startup)
npm run dev

# 4. Open http://localhost:3000 in your browser
```

For production:

```powershell
npm run build
$env:NODE_ENV="production"
npm start
```

## Privacy & Limitations

- Uploaded images are validated via MIME allowlist, magic bytes, file size (8 MB max), and pixel limits, kept strictly in RAM during active inspection (or cleared on demand), and **never stored on disk** or served statically.
- Built-in synthetic specimens (Republic of Aurelia) use fictional records and generated portraits so you can test valid, tampered, expired, and mismatched-face cases without real PII.
- Passing validation rules does **not** prove official document authenticity, and risk scores/similarity scores must **never** be used for automated legal or immigration decisions.
