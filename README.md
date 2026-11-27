# RoleFit Studio

<p align="center">
  <img src="./docs/assets/social-cover.png" alt="RoleFit Studio Cover" width="840" />
</p>

<p align="center">
  <strong>AI-Native ATS Resume &amp; Job-Match Studio — Multi-Board Job Link Extraction, Line-Cited Skill Scoring &amp; Grounded XYZ Bullet Tailoring</strong>
</p>

<p align="center">
  <a href="./README.zh-CN.md">简体中文文档</a> ·
  <a href="https://anna.partners">Built for Anna AI OS</a> ·
  <a href="./LICENSE">MIT License</a>
</p>

---

**RoleFit Studio** is an open-source, privacy-first career workbench built for job seekers, engineers, product managers, and GTM operators. Instead of black-box ATS scanners or generic chatbots that hallucinate fake employers and numbers, RoleFit Studio combines a **deterministic, line-cited ATS & Google-XYZ scoring engine** with **Anna AI OS's Cloud Executa runtime, Host LLM, live Web Search, and Persistent Storage** — requiring **zero API keys** and **zero backend setup**.

![Desktop Screenshot](./docs/assets/app-desktop-en.png)

## Key Capabilities

1. **Resilient LinkedIn & Multi-Board Job Link Extraction (`extract_job_posting` + `anna.web.*`)**
   - Extracts structured job title, company, location, and clean Markdown JDs from **LinkedIn** (`/jobs/view/...`, `/jobs/collections/?currentJobId=...`, `/jobs/search/?currentJobId=...`, `/jobs/search`), **Greenhouse**, **Lever**, **Ashby**, **Workday**, and company career pages using a 3-tier waterfall (Cloud Executa public guest/JSON-LD APIs → `anna.web.fetch` → `anna.web.search` grounded fallback) with automatic login-wall rejection and canonical source receipts.

2. **Line-Cited Weighted ATS Match Score (`0–100`)**
   - **Hard Skills & Tech Stack (`45%`)**: Open 65+ canonical skill taxonomy (`src/core/taxonomy.js`) with boundary-safe alias normalization (`k8s` ↔ `Kubernetes`, `postgres` ↔ `PostgreSQL`, `nextjs` ↔ `Next.js`, `PLG`, `RAG`, `CI/CD`, etc.), displaying exact `Resume L# ↔ JD L#` line citations on every matched or missing skill.
   - **Must-Have vs. Nice-to-Have Separation (`25%`)**: Segments JD sections so core requirements carry `2.2×` weight over bonus differentiators.
   - **Google XYZ Bullet Quantification (`20%`)**: Audits every experience bullet against Laszlo Bock's published Google XYZ standard (*Accomplished [X] as measured by [Y], by doing [Z]*).
   - **ATS Structural & Seniority Readiness (`10%`)**: Checks parser-safe headings (`Summary`, `Experience`, `Skills`, `Education`), contact completeness, and years-of-experience alignment.

3. **Hallucination-Free AI Bullet Diffs (`anna.llm.complete`)**
   - Proposes side-by-side bullet upgrades anchored to exact `Resume L#` lines. Whenever a metric is missing from your draft, RoleFit inserts explicit `[X%]` or `[N users]` verification slots rather than inventing numbers.

4. **Cited Live Company Intelligence (`anna.web.search`)**
   - Researches recent product launches, engineering/product culture, and reverse-interview questions with inline `[1]`, `[2]` markers linked to clickable domain/URL citation cards (and explicitly badges JD-only inference when offline).

5. **Data Sources, Citations & Verification (`Sources & Info` Tab)**
   - Built-in **Sources & Info** audit view and live input provenance badges clearly distinguish synthetic demo benchmarks from verified URL extractions and private user resumes, logging every external citation URL, extraction method, and UTC verification timestamp.

## Data Sources & Verification Summary

| Data Layer | How Provided | How Cited & Verified |
| --- | --- | --- |
| **Target Job Posting** | Direct paste or live URL extraction (LinkedIn, Greenhouse, Lever, Ashby, Workday, JSON-LD) | Verified against authwall/empty-page guards; displays canonical URL, pipeline method, character count & UTC timestamp |
| **Candidate Resume** | User paste or `.md`/`.txt` local file import (demo presets badged `DEMO BENCHMARK`) | Private to `anna.storage.*` / `localStorage`; every matched skill & bullet audit cites 1-indexed `Resume L#` |
| **Skill & XYZ Rubric** | Open-source `src/core/taxonomy.js` (65+ canonical skills) + Laszlo Bock Google XYZ formula | Deterministic boundary regexes; inspectable `45% / 25% / 20% / 10%` formula with zero hidden datasets |
| **Company Web Intel** | Live public web queries via `anna.web.search` + `anna.llm.complete` | Numbered `[1]`, `[2]` clickable URL & domain cards; falls back to labeled *JD-Only Structural Analysis* when offline |

## Quickstart (Standalone Local Mode)

```bash
git clone https://github.com/zwhy149/rolefit-studio.git
cd rolefit-studio
npm install
npm run dev
```

Build production web + Anna AI OS bundle & Executa archives:

```bash
npm run build
npm test
```

## Running Inside Anna AI OS

```bash
# Validate manifest, UI bundle & strict Host API surface
npm run validate:anna

# Smoke-test the bundled stdio Executa plugin (v1.0.6, 5 tools)
cd anna-app/executas/rolefit-engine
anna-app executa dev --describe
anna-app executa dev --health

# Launch local Anna App harness
cd ../..
anna-app dev
```

## Project Layout

```text
rolefit-studio/
├── index.html                 # Standalone web entry (6-tab workbench + provenance bar)
├── src/
│   ├── core/                  # Zero-dependency ATS, URL extractor & XYZ engine
│   │   ├── taxonomy.js        # 65+ canonical skills, aliases, action verbs & clichés
│   │   ├── extractor.js       # LinkedIn/Greenhouse/Lever/JSON-LD URL normalizer & parser
│   │   ├── analyzer.js        # Line-cited JD/resume parser, XYZ linter & weighted scorer
│   │   ├── exporter.js        # Cited ATS-safe Markdown, plain text & scorecard formatters
│   │   └── presets.js         # 3 labeled synthetic benchmark presets (SWE, PM, PMM)
│   ├── anna-bridge.js         # Anna App SDK connector + 3-tier URL extraction waterfall
│   ├── app.js                 # Interactive 6-tab workbench & provenance UI
│   └── style.css              # Light/Dark responsive styles (320px+ & 44px touch ready)
├── anna-app/
│   ├── app.json               # Marketplace listing metadata & verification disclosure
│   ├── manifest.json          # Schema-4 Anna App manifest (desktop + mobile)
│   └── executas/
│       ├── rolefit-engine/    # Cross-platform Node.js JSON-RPC 2.0 Executa Tool (v1.0.6)
│       └── rolefit-coach/     # Declarative SKILL.md for Anna Chat #mentions
├── scripts/
│   └── build-anna-app.mjs     # Syncs Vite bundle + builds reproducible POSIX tar.gz & Win zip
└── tests/
    └── core.test.mjs          # Unit + URL extractor + Executa stdio JSON-RPC tests
```

## License

Released under the [MIT License](./LICENSE).
