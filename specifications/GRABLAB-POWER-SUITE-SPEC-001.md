# GRABLAB-POWER-SUITE-SPEC-001 · GrabLab CMS Power Suite (`v1.8.0` – `v1.13.0`)

**Document ID:** `GRABLAB-POWER-SUITE-SPEC-001`  
**Status:** Approved — Milestones `5A`–`5E` Approved (`Q1–Q5` Confirmed 2026-12-06); Milestone `5F` (`v1.13.0`) Appended for Review  
**Versions Covered:** `v1.8.0`, `v1.9.0`, `v1.10.0`, `v1.11.0`, `v1.12.0`, `v1.13.0` (Milestones `5A`–`5F`)  
**SemVer Tier:** Backwards-Compatible `MINOR` releases (`1.x.0`) per `ADR-027c`  
**Platform Baseline:** GRAB `v1.1.0` (`grab` CLI, `Grisp`, `use data`, `use cache`, `server.asset`, `grab mcp`) + Grex JS `v1.0.0` + Go `1.26` (`CGO_ENABLED=0`)  
**Target Repository:** `urbanspress/grablab-cms.progress` (`C:\Development\grablab-cms.progress`)  
**Last Updated:** 2026-12-06  

> [!NOTE]
> **Owner Approval & Build Sequence (`2026-12-06`):** Project owner approved `GRABLAB-POWER-SUITE-SPEC-001` with confirmed decisions `Q1–Q5`, authorizing sequential execution starting with **Milestone 5A (`v1.8.0`)** followed by **Milestone 5B (`v1.9.0`)**. Milestones `5C`–`5F` proceed one release at a time after each milestone passes all Windows + Ubuntu 24.04 WSL gates and Owner Visual Approval.

---

## 1. Executive Summary & Core Non-Negotiable Invariants

### 1.1 Plain-English Overview
GrabLab CMS `v1.0.0`–`v1.7.0` established the zero-plugin content core, exclusive active theme engine, e-commerce, author publishing, universal profile studio, PostgreSQL 18 visual query loops, and automated site health monitoring. The **GrabLab CMS Power Suite (`v1.8.0`–`v1.13.0`)** turns GrabLab into a complete, self-hosted, modern publishing platform across six backwards-compatible `MINOR` releases—without ever introducing third-party plugin loaders or legacy WordPress clutter:

1. **Milestone 5A (`v1.8.0`) — Visual Form Builder & Submission Workflows:** Drag/keyboard 3-pane form studio, spam-hardened public submissions, HMAC-SHA256 webhooks, and a Shopify-style Submissions Inbox with CSV export.
2. **Milestone 5B (`v1.9.0`) — Multi-Role Editorial & Approval Workflows:** `draft -> in_review -> approved -> scheduled -> published` governance, multi-worker leased publish/unpublish scheduler, slide-over inline review threads, and side-by-side revision diffs with 1-click restore.
3. **Milestone 5C (`v1.10.0`) — Smart Media & Digital Asset Vault:** Foldered Bento asset browser, interactive `int64` basis-point focal-point crosshair picker, offline `CGO_ENABLED=0` WebP variant generation, mandatory WCAG alt-text gate, and signed/expiring download tokens (local + S3/Backblaze B2).
4. **Milestone 5D (`v1.11.0`) — Visual Menu, Navigation & Redirect Manager:** 3-pane nested menu builder with server-evaluated conditional visibility per item, `301`/`302` redirect engine with loop protection, and a bounded 404 hit logger with 1-click redirect creation.
5. **Milestone 5E (`v1.12.0`) — Multi-Language (`i18n`) Content & Automated SEO / Sitemap Engine:** Side-by-side locale switcher, automatic `hreflang` alternates, dynamic `/sitemap.xml` and `/robots.txt`, and a 3-pane live Google Search snippet preview + XSS-safe JSON-LD schema studio (`Article`, `Product`, `Book`, `FAQ`).
6. **Milestone 5F (`v1.13.0`) — Google Docs-Style Studio Post Editor, GrexBuilder Block Inserter, RankMath Live Grader, Demographic-Aware Co-Pilot, Conditional Theme Templates, Semantic `<dialog>` Popups & Competitor/Keyword Studio:** Distraction-free semantic post canvas (`<article>`, `<section>`, `<header>`, `<blockquote>`, `<figure>`) with sticky toolbar, `/block` + `+` GrexBuilder/Synced/Query/Form block inserter, right-hand Featured Image + Dynamic Data Tags + clickable Outline, real-time `int64` `0–100` SEO/Readability/Goal grader, demographic-aware offline Ollama `qwen4` / deterministic playbook writing co-pilot behind 1-click Undo / `SHA-256` snapshots, server-evaluated Theme Builder template-part swapping (`/admin/theme-templates`), native HTML5 `<dialog>` popup & slide-in drawer builder (`/admin/popups`), and `GRAB-E402` SSRF-safe Competitor & Keyword Opportunity Studio (`/admin/competitors`).

### 1.2 Non-Negotiable House & Architecture Standards
Every file, schema, endpoint, and UI screen delivered under Milestones `5A`–`5F` MUST obey all six core invariants below:

1. **Zero-Plugin Core + Exclusive Active Theme (`GRABLAB-EXPERT.md` §1–§2):**
   - Zero third-party plugin loaders, zero runtime code evaluation, zero mystery shortcodes.
   - All six capabilities live natively inside core `.grab` modules, `internal/power/*` Go packages, reversible `008`–`013` migrations, and pure `Grex JS v1.0.0` admin assets.
   - Only one theme is active at any time; inactive themes remain completely inert.
2. **Pure `CGO_ENABLED=0` Go + GRAB + Grex JS Hygiene:**
   - **Zero `<div>` soup:** `divCount === 0` across every template, form, drawer, preview, and admin workspace.
   - **Zero unsafe DOM/CSS injection:** `innerHTMLWriteCount === 0`, `eval()` / `new Function()` count `=== 0`, and `inlineStyleCount === 0` (zero `style=""` attributes; dynamic geometry, progress bars, and crosshair coordinates MUST use semantic `<progress>`, CSS classes/tokens, or SVG `setAttribute(...)`).
   - **Single-Source SVG Icons:** All workspace icons come strictly from `createElementNS` helpers in `public/admin/icons.js` (never raw `<svg>` HTML strings).
3. **Database Parity, `TEXT` Columns & Exact `int64` / `ADR-025c` Arithmetic:**
   - Every migration (`008`–`013`) ships with **PostgreSQL 18 (`pgx/v5` parameterized `$1..$N`)**, **SQLite (`modernc.org/sqlite`)**, and **MariaDB** parity, plus paired **`.down.sql`** rollback scripts (`008`–`013` for SQLite and PostgreSQL 18).
   - **Zero `VARCHAR(n)` columns** in new `008`–`013` tables: use `TEXT` for all string identifiers, slugs, enums (`CHECK` constraints), timestamps/JSON payloads, and **`BIGINT`** (`int64`) for all numeric fields (UTC millisecond timestamps, basis points `0..10000`, byte sizes, pixel dimensions, hit counts, sort orders, fence tokens, SEO/readability pillar scores).
   - Every wire response exposing numeric values or basis-point coordinates uses exact `int64` math paired with **`ADR-025c` base-10 wire strings** (zero `float64` coercion for counts, dimensions, percentages, or prices).
4. **GRAB 128-Prepared-Statement Budget Architecture (`power_db` Split + Mode Multiplexing):**
   - **Pre-Implementation Contract Verification (`grab.progress/internal/data/manager.go`):** `src/app.grab`'s primary `db` handle (`"main"`) sits at **127 / 128** startup prepared statements post-Milestone 4B, and GRAB enforces `len(p.statements) < 128` per connection pool alias (`m.pools[alias]`).
   - **Mandatory Architectural Pattern:** Open a dedicated secondary database pool alias (`set power_db to data.open using "power"`, falling back gracefully if `"power"` is not granted) for Power Suite `5A`–`5F` operations, keeping `db` (`"main"`) strictly at `127 / 128` and bounding `power_db <= 72` (`< 128`).
   - Each milestone (`5A`–`5F`) is strictly budgeted to **`<= 12` consolidated mode-multiplexed prepared statements** on `power_db` (matching the established `(:mode = ...)` pattern in `src/app.grab`), backed by pure-Go `internal/power/<module>` packages (`pgx/v5` `$1..$N` and `modernc.org/sqlite` parity) for complex compilation, validation, diffing, HMAC signing, WebP processing, visibility pruning, XML/JSON-LD generation, and RankMath/Flesch-Kincaid `int64` scoring.
5. **Plain-English Top-of-File Header Comments:**
   - Every new `.go`, `.grab`, `.sql`, `.js`, `.css`, and `.mjs` file MUST begin with two plain-English lines:
     - `# What this file does:` (or `//` / `--` / `/*`)
     - `# What happens if deleted:`
6. **Security, Auth, CSRF, Cache & `--read-only` Root Compatibility:**
   - All `/admin/*` views and `/api/admin/*` routes authenticate strictly via `grablab_session` cookie (`resolve_session`), reject MCP Bearer tokens (`401`), enforce per-session `X-CSRF-Token` (`403` on missing/invalid) on every mutating method (`POST`, `PUT`, `PATCH`, `DELETE`), and enforce strict RBAC (`admin`, `editor`, `author`, `viewer`).
   - All public dynamic mutations deterministically invalidate affected `use cache` epochs across workers.
   - Uploaded assets and generated WebP variants reside strictly under configured writable `uploads/` paths so `--read-only` container root deployments continue working with zero root-filesystem writes.

---

## 2. Mandatory 2026 Visual UI Standard (Shopify Polaris + Wix Studio Aesthetic — Zero `<div>` Soup)

All Milestone `5A`–`5E` admin interfaces MUST reject dense 2010s WordPress-style meta-boxes, stacked raw HTML tables, and unstyled forms in favor of a flagship **Shopify Polaris + Wix Studio** visual design system built **100% with semantic HTML5 elements**:

`<header>`, `<nav>`, `<main>`, `<section>`, `<article>`, `<aside>`, `<dialog>`, `<fieldset>`, `<legend>`, `<figure>`, `<figcaption>`, `<details>`, `<summary>`, `<progress>`, `<output>`, `<time>`, `<ul>`/`<ol>`/`<li>`, `<table>`/`<thead>`/`<tbody>`/`<tr>`/`<th>`/`<td>`.

### 2.1 Elevated Bento Cards & Hairline Surfaces
- **Surface Hierarchy (`public/admin/admin-ui.css` extensions):**
  - Layered elevation tokens (`--ui-surface`, `--ui-surface-2`, `--ui-surface-elevated`) with crisp `1px` hairline borders (`--ui-border`) and soft elevation shadows (`--ui-card-shadow`).
  - Unified radii: `--ui-radius-control: 10px` on inputs/buttons/tabs and `--ui-radius-card: 12px` on Bento cards, canvases, and slide-over drawers.
  - Generous whitespace: `20px–28px` internal card padding and `20px–24px` grid gaps; cards expand cleanly in place without cramped internal scrollbars (`ADR-027c`).
- **Light & Dark Theme Parity (`data-cms-theme="light|dark"`):**
  - Every new surface, hairline border, pill badge, focus ring, `<progress>` track, and `<dialog>` drawer ships full Light and Dark token pairs.
  - **WCAG Contrast Lock:** Minimum **`>= 4.5:1`** (WCAG AA) for all body text, form labels, and status pills; **`>= 7:1`** (WCAG AAA target) for primary page headings, KPI metrics, and primary button labels; **`>= 3:1`** for interactive borders, focus rings, and SVG graphics.

### 2.2 3-Pane Wix Studio Visual Builders
Milestones **5A (Visual Form Builder)**, **5D (Nested Menu Builder)**, and **5E (Live Search Snippet & SEO Studio)** MUST implement a unified semantic 3-pane workbench (`<main class="cms-studio-workbench">`):
- **Left Pane (`<aside class="cms-studio-palette" aria-label="Components and Outline">`):** Source component/field palette, outline tree, or template selector with click-to-add and keyboard reorder controls.
- **Center Pane (`<section class="cms-studio-canvas" aria-label="Live Interactive Preview">`):** Live interactive WYSIWYG preview canvas rendering real semantic HTML5 output in real time (zero `<div>`, zero `innerHTML`).
- **Right Pane (`<aside class="cms-studio-inspector" aria-label="Property Inspector">`):** Contextual `<fieldset>`/`<legend>` inspector bound to the active selection (field validation, conditional visibility rules, or SEO/schema metadata).
- **Responsive Rule:** On viewports `< 1100px`, the 3-pane workbench gracefully switches to tab-selectable panes or semantic `<dialog>` drawers with zero horizontal overflow (`scrollWidth <= innerWidth`).

### 2.3 Shopify Polaris Slide-Over Drawers, Status Pills & `tabular-nums`
- **Slide-Over Detail Drawers (`<dialog class="cms-drawer">`):**
  - Right-hand anchored `<dialog>` panels (`showModal()`) with subtle backdrop blur, `Escape` dismissal, keyboard focus trapping, and deterministic focus restoration to the triggering button.
  - Required for: Form Submission & Webhook Inspector (`5A`), Editorial Review Thread & Revision Diff Viewer (`5B`), Media Focal-Point Crosshair & Signed Link Manager (`5C`), and 404-to-Redirect Mapper (`5D`).
- **Color-Coded Status Pills (`<span class="cms-status-pill cms-status-pill--...">`):**
  - Standardized semantic pill tokens across Light + Dark modes: `Published` (emerald/gold-accent), `Scheduled` (indigo/azure), `Approved` (teal), `In Review` (amber), `Draft` (neutral slate), `Unread` (accent), `Spam` / `Failed` (crimson).
- **Numeric Precision Typography:**
  - All KPI summary strips, submission counters, UTC timestamps, basis-point coordinates (`5000 bps`), image dimensions (`1600 x 900`), WebP byte savings, redirect hit counters, and SEO character/pixel meters MUST apply `font-variant-numeric: tabular-nums`.

### 2.4 Header Navigation & Universal Profile Preservation (`ADR-027c`)
- The sticky two-tier admin header and six-tab `/admin/profile` remain intact and unchanged in structure (`viewer` continues to see only `Profile`).
- Every navigation link displays **visible text**; only `Posts` and `Pages` carry decorative WordPress-style SVGs.
- **`public/admin/nav.js` Power Suite Integration:**
  - Existing primary nav links (`Media` -> `/admin/media`, `Menus` -> `/admin/menus`) upgrade seamlessly in place to Milestones `5C` and `5D`.
  - Additive **text-only** links in the `More` dropdown (strictly RBAC-gated):
    - `Forms` (`/admin/forms`) — `admin`, `editor` (`5A`)
    - `Editorial` (`/admin/editorial`) — `admin`, `editor`, `author` (`5B`)
    - `Redirects` (`/admin/redirects`) — `admin`, `editor` (`5D`)
    - `SEO & Locales` (`/admin/seo`) — `admin`, `editor` (`5E`)
    - `Theme Templates` (`/admin/theme-templates`) — `admin`, `editor` (`5F`)
    - `Popups` (`/admin/popups`) — `admin`, `editor` (`5F`)
    - `Competitors` (`/admin/competitors`) — `admin`, `editor` (`5F`)

---

## 3. Milestone 5A (`v1.8.0`) — Visual Form Builder & Submission Workflows

### 3.1 Reversible Migration `008`
- **Migration Files:**
  - `migrations/008_power_forms.grab` (SQLite)
  - `migrations/008_power_forms_postgres.grab` (PostgreSQL 18)
  - `migrations/008_power_forms_mariadb.grab` (MariaDB)
  - `migrations/008_power_forms.down.sql` (SQLite rollback)
  - `migrations/008_power_forms_postgres.down.sql` (PostgreSQL 18 rollback)
- **Schema (`TEXT` + `BIGINT`, zero `VARCHAR(n)`):**

| Table | Key Columns & Constraints |
|---|---|
| `cms_forms` | `id TEXT PRIMARY KEY`, `slug TEXT UNIQUE NOT NULL`, `title TEXT NOT NULL`, `description TEXT NOT NULL DEFAULT ''`, `status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','archived'))`, `submit_label TEXT NOT NULL DEFAULT 'Submit'`, `success_message TEXT NOT NULL DEFAULT 'Thank you for your submission.'`, `redirect_url TEXT NOT NULL DEFAULT ''`, `honeypot_field_name TEXT NOT NULL DEFAULT 'company_website'`, `rate_limit_per_min BIGINT NOT NULL DEFAULT 10 CHECK (rate_limit_per_min BETWEEN 1 AND 1000)`, `min_submit_ms BIGINT NOT NULL DEFAULT 1200 CHECK (min_submit_ms BETWEEN 0 AND 60000)`, `webhook_url TEXT NOT NULL DEFAULT ''`, `webhook_secret_enc TEXT NOT NULL DEFAULT ''`, `webhook_enabled BIGINT NOT NULL DEFAULT 0 CHECK (webhook_enabled IN (0,1))`, `created_by TEXT NOT NULL DEFAULT 'system'`, `created_at_ms BIGINT NOT NULL`, `updated_at_ms BIGINT NOT NULL` |
| `cms_form_fields` | `id TEXT PRIMARY KEY`, `form_id TEXT NOT NULL REFERENCES cms_forms(id) ON DELETE CASCADE`, `field_key TEXT NOT NULL`, `field_type TEXT NOT NULL CHECK (field_type IN ('text','email','textarea','number','select','radio','checkbox','date','url','tel','hidden'))`, `label TEXT NOT NULL`, `placeholder TEXT NOT NULL DEFAULT ''`, `help_text TEXT NOT NULL DEFAULT ''`, `is_required BIGINT NOT NULL DEFAULT 0 CHECK (is_required IN (0,1))`, `options_json TEXT NOT NULL DEFAULT '[]'`, `validation_json TEXT NOT NULL DEFAULT '{}'`, `sort_order BIGINT NOT NULL DEFAULT 0`, `width_cols BIGINT NOT NULL DEFAULT 12 CHECK (width_cols IN (6,12))`, `created_at_ms BIGINT NOT NULL`, `updated_at_ms BIGINT NOT NULL`, `UNIQUE(form_id, field_key)` |
| `cms_form_submissions` | `id TEXT PRIMARY KEY`, `form_id TEXT NOT NULL REFERENCES cms_forms(id) ON DELETE CASCADE`, `status TEXT NOT NULL DEFAULT 'unread' CHECK (status IN ('unread','read','archived','spam'))`, `payload_json TEXT NOT NULL`, `submitter_ip_hash TEXT NOT NULL DEFAULT ''`, `user_agent TEXT NOT NULL DEFAULT ''`, `webhook_status TEXT NOT NULL DEFAULT 'none' CHECK (webhook_status IN ('none','pending','delivered','failed'))`, `webhook_http_code BIGINT NOT NULL DEFAULT 0`, `webhook_attempts BIGINT NOT NULL DEFAULT 0`, `webhook_last_error TEXT NOT NULL DEFAULT ''`, `payload_sha256 TEXT NOT NULL`, `created_at_ms BIGINT NOT NULL`, `updated_at_ms BIGINT NOT NULL` |

- **Indexes:** `idx_cms_forms_status(status, updated_at_ms)`, `idx_cms_form_fields_sort(form_id, sort_order)`, `idx_cms_form_submissions_form(form_id, status, created_at_ms)`.
- **`.down.sql` Rollback:** Drops the three indexes and `cms_form_submissions`, `cms_form_fields`, `cms_forms` in strict dependency order inside `BEGIN; ... COMMIT;`.

### 3.2 Pure-Go Engine (`internal/power/forms`) & GRAB Statement Budget
- **Statement Budget:** `<= 10` mode-multiplexed statements on `power_db` (`f_form_get`, `f_form_ins`, `f_form_upd`, `f_form_del`, `f_field_get`, `f_field_ins`, `f_field_del`, `f_sub_get`, `f_sub_ins`, `f_sub_upd_del`).
- **Semantic `<form>` / `<fieldset>` Renderer (`internal/power/forms/render.go`):**
  - Generates strictly semantic HTML5 (`<form method="post" action="/api/forms/<slug>/submit"><fieldset class="cms-form-fieldset"><legend>...</legend><p class="cms-form-field">...</p>...</fieldset></form>`).
  - Enforces `divCount === 0`, zero inline `style=""`, unique `<label for="...">` + `aria-describedby` help/error IDs, and hidden honeypot input marked `aria-hidden="true"` + CSS off-screen class (never `style=""`).
- **Spam & Abuse Protection:**
  - **Honeypot Check:** If the configurable `honeypot_field_name` is non-empty on submit, silently accept (`200`/`201` dummy receipt) or quarantine as `status = 'spam'` without firing webhooks.
  - **Minimum Dwell Check:** Signed HMAC-bound render timestamp (`_gl_ts`, `_gl_sig`); submissions faster than `min_submit_ms` are flagged as `spam`.
  - **Per-IP + Per-Form Rate Limiter:** Uses GRAB `cache.limit` keyed on `sha256(ip + ":" + form_id)` against `rate_limit_per_min` (`429 Too Many Requests` when exceeded).
- **Backend Delivery (`internal/power/forms/webhook.go` & `src/app.grab`):**
  - Pure-Go `internal/power/forms/webhook.go` implements standard RFC 2104 `crypto/hmac` + `crypto/sha256` (`X-GrabLab-Signature: sha256=<hex>`) and verifies signed payloads; GRAB runtime (`src/app.grab`) uses `crypto.sha256_hex` (`X-GrabLab-Signature-Alg: grab-sha256-v1`) alongside `X-GrabLab-Timestamp`, `X-GrabLab-Event: form.submitted`, and `X-GrabLab-Delivery-Id`.
  - **SSRF Guard (`GRAB-E402`):** Validates `webhook_url` as public `https://` only (plus explicit loopback opt-in only when test flag/env is set; rejects RFC1918 private ranges, `127.0.0.0/8`, `::1`, `169.254.0.0/16` metadata IPs, non-HTTP schemes, and DNS-resolved private targets at dial time).
  - `webhook_secret` is encrypted at rest via GRAB `crypto.encrypt_aead` (`webhook_secret_enc`) and never returned in API responses (only masked `has_secret: true`).
  - **3x Automatic Exponential-Backoff Retries (`Q1` Approved):** Automatically retries failed deliveries (`429`, `5xx`, or transport failure) up to **3 times** with exponential backoff (`100ms`, `200ms`, `400ms`), plus 1-click manual **Replay Webhook** in the Submissions Drawer, recording `webhook_status`, `webhook_http_code`, `webhook_attempts`, and `webhook_last_error`.

### 3.3 API Contracts, RBAC & CSV Export
| Method & Route | Auth / Cap | Behavior & Guardrails |
|---|---|---|
| `GET /forms/:slug` | Public | Renders published form via active exclusive theme (`404` if draft/archived). |
| `POST /api/forms/:slug/submit` | Public + Origin/Token + Rate Limit | Validates required fields, types, lengths, honeypot, dwell signature; persists submission; triggers bounded webhook; returns `201` JSON or safe relative `redirect_url`. |
| `GET /admin/forms` | `admin`, `editor` | Renders Shopify-style Forms & Submissions Inbox workspace. |
| `GET /admin/forms/:id/builder` | `admin`, `editor` | Renders 3-Pane Wix Studio Visual Form Builder for the selected form. |
| `GET /api/admin/forms` | `admin`, `editor` (Cookie) | Lists forms with `tabular-nums` submission & unread counts (`ADR-025c` strings). |
| `POST /api/admin/forms` | `admin`, `editor` + CSRF | Creates a form (`slug` validated `^[a-z0-9-]{2,80}$`, reserved-prefix protected). |
| `PUT /api/admin/forms/:id` | `admin`, `editor` + CSRF | Updates form metadata, spam settings, or encrypted webhook config (`GRAB-E402` checked). |
| `PUT /api/admin/forms/:id/fields` | `admin`, `editor` + CSRF | Atomically replaces ordered `cms_form_fields` inside a transaction (`<= 50` fields/form). |
| `DELETE /api/admin/forms/:id` | `admin`, `editor` + CSRF | Deletes form and cascaded fields/submissions. |
| `GET /api/admin/forms/:id/submissions` | `admin`, `editor` (Cookie) | Paginated submissions (`status`, `limit <= 100`, `offset`). |
| `PATCH /api/admin/forms/:id/submissions/:sub_id` | `admin`, `editor` + CSRF | Updates submission status (`unread`, `read`, `archived`, `spam`). |
| `POST /api/admin/forms/:id/submissions/:sub_id/replay-webhook` | `admin`, `editor` + CSRF | Manually replays HMAC-signed webhook delivery and updates attempt metadata. |
| `GET /api/admin/forms/:id/submissions.csv` | `admin`, `editor` (Cookie) | Streams RFC 4180 CSV (`Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`); neutralizes CSV formula injection (`=`, `+`, `-`, `@`, `\t`, `\r` prefixed with `'`). |

### 3.4 UI Blueprint (3-Pane Wix Studio Builder + Polaris Inbox)
- **3-Pane Form Builder (`/admin/forms/:id/builder`):**
  - Left `<aside>`: Draggable & keyboard-insertable field palette (`Text`, `Email`, `Textarea`, `Number`, `Select`, `Radio`, `Checkbox`, `Date`, `URL`, `Tel`, `Hidden`).
  - Center `<section>`: Live interactive semantic `<form><fieldset>` canvas with click/keyboard (`ArrowUp`/`ArrowDown` move, `Delete` remove) field selection and Light/Dark toggle preview.
  - Right `<aside>`: `<fieldset>` contextual inspector for field label, `field_key`, half/full column width (`6`/`12`), validation regex/bounds, plus a Form Settings & Webhook tab.
- **Submissions Inbox (`/admin/forms`):**
  - Bento KPI header strip (`Total Forms`, `Unread Inbox`, `Delivered Webhooks`, `Blocked Spam` in `tabular-nums`), pill filter bar (`Unread`, `Read`, `Archived`, `Spam`), semantic submissions table, and right-hand `<dialog class="cms-drawer">` Slide-Over Submission Drawer showing formatted field values, `payload_sha256`, webhook HTTP status + Replay button, and 1-click CSV export.

---

## 4. Milestone 5B (`v1.9.0`) — Multi-Role Editorial & Approval Workflows

### 4.1 Reversible Migration `009`
- **Migration Files:**
  - `migrations/009_power_editorial.grab` (SQLite)
  - `migrations/009_power_editorial_postgres.grab` (PostgreSQL 18)
  - `migrations/009_power_editorial_mariadb.grab` (MariaDB)
  - `migrations/009_power_editorial.down.sql` (SQLite rollback)
  - `migrations/009_power_editorial_postgres.down.sql` (PostgreSQL 18 rollback)
- **Schema (`TEXT` + `BIGINT`, zero `VARCHAR(n)`):**

| Table | Key Columns & Constraints |
|---|---|
| `cms_editorial_reviews` | `id TEXT PRIMARY KEY`, `entry_id BIGINT NOT NULL REFERENCES entries(id) ON DELETE CASCADE`, `reviewer_user_id BIGINT NULL REFERENCES users(id) ON DELETE SET NULL`, `author_user_id BIGINT NULL REFERENCES users(id) ON DELETE SET NULL`, `from_status TEXT NOT NULL`, `to_status TEXT NOT NULL`, `decision TEXT NOT NULL CHECK (decision IN ('submitted','comment','changes_requested','approved','rejected','scheduled','published','unpublished','restored'))`, `field_anchor TEXT NOT NULL DEFAULT 'general'`, `comment_text TEXT NOT NULL`, `is_resolved BIGINT NOT NULL DEFAULT 0 CHECK (is_resolved IN (0,1))`, `created_at_ms BIGINT NOT NULL`, `updated_at_ms BIGINT NOT NULL` |
| `cms_entry_schedules` | `id TEXT PRIMARY KEY`, `entry_id BIGINT NOT NULL REFERENCES entries(id) ON DELETE CASCADE`, `action TEXT NOT NULL CHECK (action IN ('publish','unpublish'))`, `scheduled_for_ms BIGINT NOT NULL`, `status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','leased','completed','cancelled','failed'))`, `lease_owner TEXT NOT NULL DEFAULT ''`, `lease_expires_at_ms BIGINT NOT NULL DEFAULT 0`, `fence_token BIGINT NOT NULL DEFAULT 1 CHECK (fence_token >= 1)`, `last_error TEXT NOT NULL DEFAULT ''`, `created_by BIGINT NULL REFERENCES users(id) ON DELETE SET NULL`, `created_at_ms BIGINT NOT NULL`, `updated_at_ms BIGINT NOT NULL` |
| `cms_entry_revisions` | `id TEXT PRIMARY KEY`, `entry_id BIGINT NOT NULL REFERENCES entries(id) ON DELETE CASCADE`, `revision_num BIGINT NOT NULL CHECK (revision_num >= 1)`, `title TEXT NOT NULL`, `slug TEXT NOT NULL`, `status TEXT NOT NULL`, `body_html TEXT NOT NULL DEFAULT ''`, `custom_fields_json TEXT NOT NULL DEFAULT '{}'`, `meta_title TEXT NOT NULL DEFAULT ''`, `meta_description TEXT NOT NULL DEFAULT ''`, `content_sha256 TEXT NOT NULL`, `change_summary TEXT NOT NULL DEFAULT ''`, `created_by BIGINT NULL REFERENCES users(id) ON DELETE SET NULL`, `created_at_ms BIGINT NOT NULL`, `UNIQUE(entry_id, revision_num)` |

- **Indexes:** `idx_cms_editorial_reviews_entry(entry_id, created_at_ms)`, `idx_cms_entry_schedules_due(status, scheduled_for_ms)`, `idx_cms_entry_revisions_entry(entry_id, revision_num)`.
- **`.down.sql` Rollback:** Drops the three indexes and `cms_entry_revisions`, `cms_entry_schedules`, `cms_editorial_reviews` inside `BEGIN; ... COMMIT;`.

### 4.2 Workflow State Machine & Role Capabilities
- **Canonical States:** `draft` -> `in_review` -> `approved` -> `scheduled` -> `published` (plus `changes_requested` returning to `draft`, and `published -> draft` via unpublish).
- **Compatibility with Existing `entries` Table:** `entries.status` accepts the exact 5 workflow values (`draft`, `in_review`, `approved`, `scheduled`, `published`); public routing, query loops, and `sitemap.xml` strictly serve **`published`** entries only.
- **Role Permission Matrix:**
  - **`author`:** Create/edit own `draft` entries, attach inline replies, submit own entry (`draft -> in_review`), view own revision diffs. **Blocked (`403`)** from self-approving, scheduling, publishing, unpublishing, or restoring other users' entries.
  - **`editor` / `admin`:** Full access to request changes, approve, schedule future publish/unpublish, publish immediately, unpublish, resolve review threads, and 1-click restore any revision.
  - **`viewer`:** Zero editorial access (`403`).

### 4.3 Leased Background Scheduler & Side-by-Side Revision Diff (`internal/power/editorial`)
- **Statement Budget:** `<= 10` mode-multiplexed statements on `power_db`.
- **Multi-Worker Leased Scheduler (`internal/power/editorial/scheduler.go`):**
  - Safe under multi-worker `Grisp` execution using atomic fenced compare-and-set leasing (`status = 'pending' OR (status = 'leased' AND lease_expires_at_ms < :now)` with `fence_token = fence_token + 1`, 30-second lease TTL).
  - Transitions `entries.status` (`scheduled -> published` or `published -> draft`), stamps `published_at`, appends a `'published'`/`'unpublished'` row to `cms_editorial_reviews`, and deterministically invalidates `use cache` entry/archive/menu/sitemap epochs.
  - Exposes both a periodic background worker sweep (`5s–15s` interval) AND an authenticated/test-callable `POST /api/admin/editorial/scheduler/tick` for deterministic testing without sleep timers.
- **Revision Snapshot & Diff Engine (`internal/power/editorial/diff.go`):**
  - Every entry save or workflow transition writes an immutable `cms_entry_revisions` snapshot with `content_sha256`.
  - Pure-Go Myers/LCS line & field diff produces structured `{ field, hunks: [{ op: 'eq'|'add'|'del', line_a, line_b, text }] }` JSON (rendered on client via semantic `<ins>`/`<del>` elements—zero `innerHTML`).
  - **1-Click Restore:** Restores selected revision's `title`, `body_html`, `custom_fields_json`, `meta_title`, and `meta_description` into `entries` while creating a **new** incremental revision (`max_rev + 1`) so audit history is never erased.

### 4.4 API Contracts & UI Blueprint
| Method & Route | Auth / Cap | Behavior & Guardrails |
|---|---|---|
| `GET /admin/editorial` | `admin`, `editor`, `author` | Polaris Editorial Approval Queue & Scheduled Calendar view. |
| `POST /api/admin/entries/:id/workflow` | Role-gated + CSRF | Validates legal state transition + role capability (`403` on author self-approve), records `cms_editorial_reviews`, snapshots revision, invalidates `use cache`. |
| `GET/POST/PATCH /api/admin/entries/:id/reviews` | `admin`, `editor`, `author` + CSRF | Lists, adds, or resolves (`is_resolved = 1`) anchored inline editorial comment threads. |
| `GET/POST/DELETE /api/admin/entries/:id/schedules` | `admin`, `editor` + CSRF | Schedules future UTC millisecond `publish` or `unpublish` (entry must be `approved`/`scheduled` for publish) or cancels pending schedule. |
| `GET /api/admin/entries/:id/revisions` | `admin`, `editor`, `author` | Lists immutable revision history with `content_sha256` and author metadata. |
| `GET /api/admin/entries/:id/revisions/diff` | `admin`, `editor`, `author` | Compares `?from=<rev>&to=<rev>` returning structured semantic diff hunks. |
| `POST /api/admin/entries/:id/revisions/:rev_id/restore` | `admin`, `editor` + CSRF | Atomically restores revision fields as a new incremental revision (`+1`). |

- **UI Highlights:**
  - `/admin/editorial`: Bento queue summary (`In Review`, `Approved`, `Scheduled`, `Changes Requested` in `tabular-nums`), color-coded status pills, filterable queue cards, and upcoming schedule timeline.
  - **Slide-Over Editorial Review & Diff Drawer (`<dialog class="cms-drawer">`):** Anchored inline comment thread list (`Title`, `Body`, `SEO Meta`, `General`) with Resolve toggle, plus a semantic side-by-side Revision Diff viewer (`<section>` split panes using `<del>` and `<ins>`) and a confirmed 1-click **Restore This Version** action.

---

## 5. Milestone 5C (`v1.10.0`) — Smart Media & Digital Asset Vault

### 5.1 Reversible Migration `010`
- **Migration Files:**
  - `migrations/010_power_media.grab` (SQLite)
  - `migrations/010_power_media_postgres.grab` (PostgreSQL 18)
  - `migrations/010_power_media_mariadb.grab` (MariaDB)
  - `migrations/010_power_media.down.sql` (SQLite rollback)
  - `migrations/010_power_media_postgres.down.sql` (PostgreSQL 18 rollback)
- **Schema (`TEXT` + `BIGINT`, zero `VARCHAR(n)` — additive alongside existing `media` table so `010.down.sql` rolls back cleanly without `ALTER TABLE DROP COLUMN`):**

| Table | Key Columns & Constraints |
|---|---|
| `cms_media_folders` | `id TEXT PRIMARY KEY`, `parent_id TEXT NULL REFERENCES cms_media_folders(id) ON DELETE SET NULL`, `slug TEXT NOT NULL`, `name TEXT NOT NULL`, `sort_order BIGINT NOT NULL DEFAULT 0`, `created_by BIGINT NULL REFERENCES users(id) ON DELETE SET NULL`, `created_at_ms BIGINT NOT NULL`, `updated_at_ms BIGINT NOT NULL`, `UNIQUE(parent_id, slug)` |
| `cms_media_asset_meta` | `media_id BIGINT PRIMARY KEY REFERENCES media(id) ON DELETE CASCADE`, `folder_id TEXT NULL REFERENCES cms_media_folders(id) ON DELETE SET NULL`, `focal_x_bps BIGINT NOT NULL DEFAULT 5000 CHECK (focal_x_bps BETWEEN 0 AND 10000)`, `focal_y_bps BIGINT NOT NULL DEFAULT 5000 CHECK (focal_y_bps BETWEEN 0 AND 10000)`, `storage_backend TEXT NOT NULL DEFAULT 'local' CHECK (storage_backend IN ('local','s3','b2'))`, `remote_object_key TEXT NOT NULL DEFAULT ''`, `updated_at_ms BIGINT NOT NULL` |
| `cms_media_variants` | `id TEXT PRIMARY KEY`, `media_id BIGINT NOT NULL REFERENCES media(id) ON DELETE CASCADE`, `variant_key TEXT NOT NULL CHECK (variant_key IN ('thumb_320','card_640','content_1024','hero_1600'))`, `format TEXT NOT NULL DEFAULT 'webp' CHECK (format IN ('webp'))`, `width BIGINT NOT NULL CHECK (width > 0)`, `height BIGINT NOT NULL CHECK (height > 0)`, `byte_size BIGINT NOT NULL CHECK (byte_size > 0)`, `storage_path TEXT UNIQUE NOT NULL`, `focal_x_bps BIGINT NOT NULL CHECK (focal_x_bps BETWEEN 0 AND 10000)`, `focal_y_bps BIGINT NOT NULL CHECK (focal_y_bps BETWEEN 0 AND 10000)`, `sha256_hex TEXT NOT NULL`, `created_at_ms BIGINT NOT NULL`, `UNIQUE(media_id, variant_key, format)` |
| `cms_download_tokens` | `id TEXT PRIMARY KEY`, `media_id BIGINT NOT NULL REFERENCES media(id) ON DELETE CASCADE`, `token_hash TEXT UNIQUE NOT NULL`, `label TEXT NOT NULL DEFAULT ''`, `storage_backend TEXT NOT NULL DEFAULT 'local' CHECK (storage_backend IN ('local','s3','b2'))`, `max_downloads BIGINT NOT NULL DEFAULT 10 CHECK (max_downloads BETWEEN 1 AND 100000)`, `remaining_downloads BIGINT NOT NULL CHECK (remaining_downloads >= 0)`, `expires_at_ms BIGINT NOT NULL`, `is_revoked BIGINT NOT NULL DEFAULT 0 CHECK (is_revoked IN (0,1))`, `created_by BIGINT NULL REFERENCES users(id) ON DELETE SET NULL`, `created_at_ms BIGINT NOT NULL`, `last_used_at_ms BIGINT NOT NULL DEFAULT 0` |

- **Indexes:** `idx_cms_media_folders_parent(parent_id, sort_order)`, `idx_cms_media_asset_meta_folder(folder_id)`, `idx_cms_media_variants_media(media_id, variant_key)`, `idx_cms_download_tokens_media(media_id, expires_at_ms)`.
- **`.down.sql` Rollback:** Drops the four indexes and `cms_download_tokens`, `cms_media_variants`, `cms_media_asset_meta`, `cms_media_folders` inside `BEGIN; ... COMMIT;`.

### 5.2 Offline Pure-Go WebP Variants, Focal-Point Math & WCAG Alt-Text Gate (`internal/power/media`)
- **Statement Budget:** `<= 12` mode-multiplexed statements on `power_db`.
- **Offline `CGO_ENABLED=0` Image & WebP Pipeline:**
  - Decodes uploaded PNG/JPEG/GIF/WebP using Go standard library (`image/png`, `image/jpeg`, `image/gif`) + `golang.org/x/image/webp`.
  - Resamples using `golang.org/x/image/draw` (`CatmullRom`) across four standard responsive widths (`thumb_320`: 320px, `card_640`: 640px, `content_1024`: 1024px, `hero_1600`: 1600px — never upscaling past original dimensions).
  - Encodes `.webp` variants strictly with **zero CGO** (note: `golang.org/x/image/webp` is decode-only, so `internal/power/media/webp_encode.go` implements a deterministic pure-Go RIFF `VP8L` lossless WebP encoder—or vetted zero-CGO pure-Go WebP dependency—so `CGO_ENABLED=0` Windows and Linux builds require zero C `libwebp` toolchains).
- **Exact `int64` Basis-Point Focal-Point Cropping:**
  - Focal coordinates `(focal_x_bps, focal_y_bps)` range `0..10000` (`5000, 5000` = dead center `50.00%, 50.00%`).
  - Crop window calculations use pure `int64` arithmetic (`offset = (source_dim - crop_dim) * focal_bps / 10000`) with clamped bounds, guaranteeing identical deterministic pixel crops across Windows, Linux, and Mac without floating-point rounding.
  - Updating focal point atomically regenerates affected WebP variants and updates `ETag` / cache keys.
- **Mandatory WCAG Alt-Text Gate (Hardened from `v0.4`):**
  - Uploading or updating any image with empty `alt_text` and `is_decorative == 0` returns **`422 Unprocessable Entity`** (`wcag_alt_text_required`).
  - Publishing an entry via `5B` workflow or entry editor that references an un-alted non-decorative `media` record triggers a pre-publish WCAG warning/block (`422` unless resolved or marked decorative).

### 5.3 Signed / Expiring Download Links (Local + S3 / Backblaze B2)
- **Token Security:** Raw bearer download tokens (`32` random bytes URL-safe base64) are returned **once** at creation time; only `sha256_hex(token)` is persisted in `cms_download_tokens.token_hash`.
- **Local Download Route (`GET /downloads/:token`):**
  - Atomically checks `is_revoked = 0 AND expires_at_ms > :now AND remaining_downloads > 0`, decrements `remaining_downloads = remaining_downloads - 1`, updates `last_used_at_ms`, and streams the confined file from `uploads/` with `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`, and `Cache-Control: no-store` (`410 Gone` once expired/exhausted/revoked).
- **S3 / Backblaze B2 Compatibility (`internal/power/media/s3sigv4.go`):**
  - Optional per-site `storage_backend` (`local` default, or `s3` / `b2` via S3-compatible endpoint).
  - Pure-Go AWS SigV4 pre-signed `GET` URL generator using env-backed or AEAD-encrypted credentials, validated strictly against `GRAB-E402` HTTPS public host allowlists (zero plaintext credentials in SQL or client responses).

### 5.4 API Contracts & UI Blueprint
| Method & Route | Auth / Cap | Behavior & Guardrails |
|---|---|---|
| `GET /admin/media` | `admin`, `editor`, `author` | Upgrades `/admin/media` to the Shopify Polaris Media & Digital Asset Vault. |
| `GET/POST/PATCH/DELETE /api/admin/media/folders` | `admin`, `editor` + CSRF | Manages hierarchical media folders (`depth <= 5`, cycle-checked). |
| `GET /api/admin/media` | `admin`, `editor`, `author` | Lists assets filtered by `folder_id`, `wcag_missing`, `mime_type`, with WebP variant metadata. |
| `POST /api/admin/media/upload` | `admin`, `editor`, `author` + CSRF | Confined upload, magic-byte sniffing, SVG/HTML rejection, mandatory `alt_text`/`is_decorative` `422` gate, async/sync WebP variant generation. |
| `PATCH /api/admin/media/:id/meta` | `admin`, `editor`, `author` + CSRF | Updates `folder_id`, `alt_text`/`is_decorative`, and `(focal_x_bps, focal_y_bps)` triggering variant regeneration. |
| `POST /api/admin/media/:id/download-tokens` | `admin`, `editor` + CSRF | Issues signed/expiring download link (local or S3/B2) returning plaintext URL once. |
| `DELETE /api/admin/media/download-tokens/:token_id` | `admin`, `editor` + CSRF | Immediately revokes active download token (`is_revoked = 1`). |
| `GET /downloads/:token` | Public (Token-gated) | Streams local asset or redirects (`302`) to short-lived SigV4 URL after atomic decrement. |

- **UI Highlights:**
  - **Polaris Vault Browser:** Left `<aside>` folder tree (`All Assets`, `Uncategorized`, nested folders, `Missing Alt Text` smart filter), center Bento card grid displaying crisp WebP thumbnails, `tabular-nums` dimensions & WebP savings pills, and WCAG `Alt OK` / `Alt Missing` status pills.
  - **Slide-Over Asset Inspector (`<dialog class="cms-drawer">`):** Interactive **Focal-Point Crosshair Picker** rendered via semantic `<figure>` + overlaid `<svg>` crosshair (`setAttribute("cx", ...)` / `setAttribute("cy", ...)` — **zero inline `style=""`**) supporting pointer click and keyboard Arrow keys (`100 bps` = `1%` steps), paired with the alt-text editor, variant table, and Signed Download Token generator/revoker.

---

## 6. Milestone 5D (`v1.11.0`) — Visual Menu, Navigation & Redirect Manager

### 6.1 Reversible Migration `011`
- **Migration Files:**
  - `migrations/011_power_navigation.grab` (SQLite)
  - `migrations/011_power_navigation_postgres.grab` (PostgreSQL 18)
  - `migrations/011_power_navigation_mariadb.grab` (MariaDB)
  - `migrations/011_power_navigation.down.sql` (SQLite rollback)
  - `migrations/011_power_navigation_postgres.down.sql` (PostgreSQL 18 rollback)
- **Schema (`TEXT` + `BIGINT`, zero `VARCHAR(n)`):**

| Table | Key Columns & Constraints |
|---|---|
| `cms_menus` | `id TEXT PRIMARY KEY`, `slug TEXT UNIQUE NOT NULL`, `name TEXT NOT NULL`, `location TEXT NULL CHECK (location IN ('primary','footer','mobile','sidebar'))`, `description TEXT NOT NULL DEFAULT ''`, `created_at_ms BIGINT NOT NULL`, `updated_at_ms BIGINT NOT NULL` |
| `cms_menu_items` | `id TEXT PRIMARY KEY`, `menu_id TEXT NOT NULL REFERENCES cms_menus(id) ON DELETE CASCADE`, `parent_id TEXT NULL REFERENCES cms_menu_items(id) ON DELETE CASCADE`, `label TEXT NOT NULL`, `link_type TEXT NOT NULL CHECK (link_type IN ('entry','custom','taxonomy','form'))`, `entry_id BIGINT NULL REFERENCES entries(id) ON DELETE SET NULL`, `target_url TEXT NOT NULL DEFAULT ''`, `open_in_new_tab BIGINT NOT NULL DEFAULT 0 CHECK (open_in_new_tab IN (0,1))`, `css_class TEXT NOT NULL DEFAULT ''`, `visibility_rules_json TEXT NOT NULL DEFAULT '{}'`, `sort_order BIGINT NOT NULL DEFAULT 0`, `created_at_ms BIGINT NOT NULL`, `updated_at_ms BIGINT NOT NULL` |
| `cms_redirects` | `id TEXT PRIMARY KEY`, `source_path TEXT UNIQUE NOT NULL`, `target_path TEXT NOT NULL`, `status_code BIGINT NOT NULL DEFAULT 301 CHECK (status_code IN (301,302))`, `is_active BIGINT NOT NULL DEFAULT 1 CHECK (is_active IN (0,1))`, `hit_count BIGINT NOT NULL DEFAULT 0 CHECK (hit_count >= 0)`, `notes TEXT NOT NULL DEFAULT ''`, `created_by BIGINT NULL REFERENCES users(id) ON DELETE SET NULL`, `created_at_ms BIGINT NOT NULL`, `updated_at_ms BIGINT NOT NULL`, `last_hit_at_ms BIGINT NOT NULL DEFAULT 0` |
| `cms_not_found_logs` | `id TEXT PRIMARY KEY`, `request_path TEXT UNIQUE NOT NULL`, `hit_count BIGINT NOT NULL DEFAULT 1 CHECK (hit_count >= 1)`, `last_referrer TEXT NOT NULL DEFAULT ''`, `resolved_redirect_id TEXT NULL REFERENCES cms_redirects(id) ON DELETE SET NULL`, `first_seen_at_ms BIGINT NOT NULL`, `last_seen_at_ms BIGINT NOT NULL` |

- **Indexes:** `idx_cms_menus_location(location)`, `idx_cms_menu_items_tree(menu_id, parent_id, sort_order)`, `idx_cms_redirects_active(is_active, source_path)`, `idx_cms_not_found_hits(hit_count, last_seen_at_ms)`.
- **`.down.sql` Rollback:** Drops the four indexes and `cms_not_found_logs`, `cms_redirects`, `cms_menu_items`, `cms_menus` inside `BEGIN; ... COMMIT;`.

### 6.2 Conditional Menu Rendering, Routing Precedence & Loop Guard (`internal/power/navigation`)
- **Statement Budget:** `<= 12` mode-multiplexed statements on `power_db`.
- **Legacy `v0.4` Compatibility:** Existing `menus` and `menu_items` tables remain intact for `v1.0` contract tests and `grab mcp` `list_menus`; theme rendering reads `cms_menus`/`cms_menu_items` when configured for a slot and seamlessly falls back to legacy `menus` otherwise.
- **Server-Evaluated Conditional Visibility:**
  - Each `cms_menu_items.visibility_rules_json` uses the existing `internal/nextgen/visibility` `Ruleset` engine (`auth.is_authenticated`, `user.role`, `route.type`, `route.slug`, `entry.status`, `time.utc_ms`).
  - Hidden items and their entire nested subtrees (max nesting depth `4`, cycle-checked) are pruned **on the server** before emitting `<nav><ul><li><a>` markup—hidden links never appear in HTML source.
- **Deterministic Public Routing Precedence:**
  1. Reserved system prefixes (`/admin`, `/api`, `/static`, `/downloads`, `/_health`, `/_ready`, `/sitemap.xml`, `/robots.txt`)
  2. Published canonical entries (`entries` / `cms_entry_localizations`) & taxonomy/shop/author archives
  3. Active `cms_redirects` (`301`/`302` + atomic `hit_count = hit_count + 1` and `last_hit_at_ms`)
  4. Automatic `slug_history` (`301`) from slug renames
  5. `404 Not Found` + bounded `cms_not_found_logs` upsert (normalizes path `<= 255` chars, strips query parameters/tokens, stores zero client IPs, and caps table growth at `10,000` oldest-unresolved rows to prevent scanner DB exhaustion).
- **Redirect Safety Validation (`internal/power/navigation/redirects.go`):**
  - Rejects (`422` / `409`): self-loops (`source_path == target_path`), multi-hop redirect cycles (DFS cycle check across active `cms_redirects` + `slug_history`), reserved system prefixes as `source_path`, `javascript:`/`data:` target schemes, and live published entry path collisions.
  - Every menu or redirect mutation atomically invalidates `use cache` routing/menu/sitemap epochs.

### 6.3 API Contracts & UI Blueprint
| Method & Route | Auth / Cap | Behavior & Guardrails |
|---|---|---|
| `GET /admin/menus` | `admin`, `editor` | Upgrades `/admin/menus` to the 3-Pane Wix Studio Nested Menu Builder. |
| `GET /admin/redirects` | `admin`, `editor` | Shopify Polaris Redirect Manager & 404 Hit Monitor. |
| `GET/POST/PUT/DELETE /api/admin/menus` | `admin`, `editor` + CSRF | CRUD for menus, slot assignment (`primary`/`footer`/`mobile`/`sidebar`), and atomic nested tree saves (`depth <= 4`, cycle check). |
| `GET/POST/PUT/DELETE /api/admin/redirects` | `admin`, `editor` + CSRF | CRUD for manual `301`/`302` rules + read-only view of automatic `slug_history` `301`s. |
| `GET /api/admin/not-found-logs` | `admin`, `editor` | Lists 404 paths sorted by `hit_count DESC` with `resolved_redirect_id` status. |
| `POST /api/admin/not-found-logs/:id/resolve` | `admin`, `editor` + CSRF | 1-click creates a `cms_redirects` rule from a logged 404 path and links `resolved_redirect_id`. |

- **UI Highlights:**
  - **3-Pane Wix Studio Menu Builder (`/admin/menus`):** Left `<aside>` item sources (`Pages`, `Posts`, `Taxonomies`, `Forms`, `Custom URL`), Center `<section>` nested drag-and-drop AND full keyboard (`Alt+ArrowUp/Down/Left/Right`) tree canvas + live `<nav>` preview, Right `<aside>` item inspector (`label`, `open_in_new_tab`, and visual Conditional Visibility rules builder).
  - **Polaris Redirect Manager (`/admin/redirects`):** Tabbed Bento view (`Redirects` + `404 Hit Monitor`) with `tabular-nums` hit counters, active/paused status pills, and a right-hand `<dialog class="cms-drawer">` for 1-click "Create 301/302 Redirect from 404".

---

## 7. Milestone 5E (`v1.12.0`) — Multi-Language (`i18n`) Content & Automated SEO / Sitemap Engine

### 7.1 Reversible Migration `012`
- **Migration Files:**
  - `migrations/012_power_i18n_seo.grab` (SQLite)
  - `migrations/012_power_i18n_seo_postgres.grab` (PostgreSQL 18)
  - `migrations/012_power_i18n_seo_mariadb.grab` (MariaDB)
  - `migrations/012_power_i18n_seo.down.sql` (SQLite rollback)
  - `migrations/012_power_i18n_seo_postgres.down.sql` (PostgreSQL 18 rollback)
- **Schema (`TEXT` + `BIGINT`, zero `VARCHAR(n)`):**

| Table | Key Columns & Constraints |
|---|---|
| `cms_locales` | `code TEXT PRIMARY KEY`, `label TEXT NOT NULL`, `native_label TEXT NOT NULL`, `url_prefix TEXT NOT NULL DEFAULT ''`, `is_default BIGINT NOT NULL DEFAULT 0 CHECK (is_default IN (0,1))`, `is_rtl BIGINT NOT NULL DEFAULT 0 CHECK (is_rtl IN (0,1))`, `is_active BIGINT NOT NULL DEFAULT 1 CHECK (is_active IN (0,1))`, `sort_order BIGINT NOT NULL DEFAULT 0`, `created_at_ms BIGINT NOT NULL`, `updated_at_ms BIGINT NOT NULL` |
| `cms_entry_localizations` | `id TEXT PRIMARY KEY`, `entry_id BIGINT NOT NULL REFERENCES entries(id) ON DELETE CASCADE`, `locale_code TEXT NOT NULL REFERENCES cms_locales(code) ON DELETE RESTRICT`, `slug TEXT NOT NULL`, `full_path TEXT UNIQUE NOT NULL`, `title TEXT NOT NULL`, `body_html TEXT NOT NULL DEFAULT ''`, `excerpt TEXT NOT NULL DEFAULT ''`, `custom_fields_json TEXT NOT NULL DEFAULT '{}'`, `meta_title TEXT NOT NULL DEFAULT ''`, `meta_description TEXT NOT NULL DEFAULT ''`, `canonical_url TEXT NOT NULL DEFAULT ''`, `robots_directive TEXT NOT NULL DEFAULT 'index,follow'`, `og_image_media_id BIGINT NULL REFERENCES media(id) ON DELETE SET NULL`, `schema_type TEXT NOT NULL DEFAULT 'Article' CHECK (schema_type IN ('Article','Product','Book','FAQ','None'))`, `schema_override_json TEXT NOT NULL DEFAULT '{}'`, `translation_status TEXT NOT NULL DEFAULT 'draft' CHECK (translation_status IN ('draft','in_review','published','needs_update'))`, `source_sha256 TEXT NOT NULL DEFAULT ''`, `published_at_ms BIGINT NOT NULL DEFAULT 0`, `created_at_ms BIGINT NOT NULL`, `updated_at_ms BIGINT NOT NULL`, `UNIQUE(entry_id, locale_code)` |
| `cms_seo_templates` | `id TEXT PRIMARY KEY`, `content_type_slug TEXT UNIQUE NOT NULL`, `title_template TEXT NOT NULL DEFAULT '{{title}} | {{site_name}}'`, `description_template TEXT NOT NULL DEFAULT '{{excerpt}}'`, `default_schema_type TEXT NOT NULL DEFAULT 'Article' CHECK (default_schema_type IN ('Article','Product','Book','FAQ','None'))`, `default_robots TEXT NOT NULL DEFAULT 'index,follow'`, `og_fallback_media_id BIGINT NULL REFERENCES media(id) ON DELETE SET NULL`, `updated_at_ms BIGINT NOT NULL` |

- **Indexes:** `idx_cms_locales_active(is_active, sort_order)`, `idx_cms_entry_loc_locale(locale_code, translation_status)`, `idx_cms_entry_loc_path(full_path)`.
- **`.down.sql` Rollback:** Drops the three indexes and `cms_seo_templates`, `cms_entry_localizations`, `cms_locales` inside `BEGIN; ... COMMIT;`.

### 7.2 Multi-Language Routing, `hreflang`, Dynamic Sitemaps & XSS-Safe JSON-LD (`internal/power/i18nseo`)
- **Statement Budget:** `<= 12` mode-multiplexed statements on `power_db`.
- **Locale Routing & `hreflang` Engine:**
  - Default locale (`is_default = 1`, seeded `'en'`) serves at root (`/:slug`, `/blog/:slug`) so **100% of existing URLs remain unchanged**.
  - Active non-default locales (`es`, `fr`, `de`, `pt-BR`, etc., validated BCP-47 `^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$`) serve at `/:locale/:slug` (e.g., `/es/hola-mundo`), setting `<html lang="..." dir="ltr|rtl">`.
  - Renders `<link rel="canonical" href="...">` plus complete reciprocal `<link rel="alternate" hreflang="<code|x-default>" href="...">` tags in `<head>` for every published localization of an entry.
  - When a default-locale entry's body/title changes, sibling `published` localizations whose `source_sha256` differs are automatically marked `needs_update` (without unpublishing live translations).
- **Dynamic `/sitemap.xml` & `/robots.txt`:**
  - `GET /sitemap.xml`: Emits valid XML (`application/xml; charset=utf-8`) with `xmlns:xhtml="http://www.w3.org/1999/xhtml"` `<xhtml:link rel="alternate" hreflang="...">` clusters and ISO-8601 `<lastmod>`. Automatically excludes `draft`, `in_review`, `scheduled`, and `noindex` URLs, and paginates via `/sitemap-index.xml` + `/sitemap-:page.xml` if total URLs exceed `5,000`. Cached in `use cache` with epoch invalidation on publish/unpublish/locale/redirect mutations.
  - `GET /robots.txt`: Serves admin-editable rules (`site_settings.seo_robots_txt`), disallowing `/admin/`, `/api/`, `/downloads/` by default and always appending `Sitemap: <canonical_origin>/sitemap.xml`.
- **XSS-Safe JSON-LD Schema Builders (`internal/power/i18nseo/jsonld.go`):**
  - Typed schema builders for `Article`, `Product` (binding exact `ADR-025c` price string, `"USD"`, and availability from `v1.1.0`), `Book` (binding ISBN-13, author, series from `v1.4.0`), and `FAQ` (validated Q&A items).
  - Strict JSON-LD escaping (`<`, `>`, `&`, `\u2028`, `\u2029` -> `\u003c/script\u003e`) eliminating inline `<script>` breakout XSS.

### 7.3 1-Click Safe GrabLab Updater (`/admin/updates` — Confirmed in `Q5`)
- **Admin-Only Safe Release Updater (`GET /admin/updates`, `admin` + `X-CSRF-Token`, MCP blocked):**
  - Checks `urbanspress/grablab-cms.stable` GitHub Releases over `GRAB-E402`-allowlisted `https://api.github.com` / `https://github.com` (opt-in/triggered by admin, zero unrequested background telemetry).
  - Verifies release bundle integrity strictly against published `SHA256SUMS.txt` (`sha256` constant-time match) before staging any update.
  - Creates an automatic **`SHA-256` + `.down.sql` pre-update backup snapshot** (capturing DB migration version, settings, and active theme/binary manifest digests) prior to applying an update.
  - Provides **1-Click Rollback** in `/admin/updates` to restore the pre-update snapshot and run paired `.down.sql` rollback safely if verification fails or the admin chooses to revert.

### 7.4 API Contracts & UI Blueprint
| Method & Route | Auth / Cap | Behavior & Guardrails |
|---|---|---|
| `GET /sitemap.xml`, `/sitemap-:page.xml` | Public | Dynamic XML sitemap with `hreflang` clusters (`Cache-Control` + `ETag` + `use cache`). |
| `GET /robots.txt` | Public | Dynamic `robots.txt` with `Sitemap:` footer. |
| `GET /admin/seo` | `admin`, `editor` | 3-Pane Wix Studio SEO Studio, Sitemap/Robots & Locales Workbench. |
| `GET/POST/PATCH/DELETE /api/admin/locales` | `admin` + CSRF | Manages active BCP-47 locales, RTL flag, and default locale (`DELETE` blocked via `ON DELETE RESTRICT` if translations exist). |
| `GET/PUT /api/admin/entries/:id/localizations/:locale` | `admin`, `editor`, `author` + CSRF | Creates/updates entry localization, enforces slug uniqueness & reserved-prefix protection, updates `source_sha256`. |
| `GET/PUT /api/admin/seo/templates` | `admin`, `editor` + CSRF | Manages tokenized title/description templates, default schema types, and `robots.txt` directives. |
| `POST /api/admin/seo/preview` | `admin`, `editor`, `author` + CSRF | Returns live evaluated snippet widths (px/char counts as `int64` + `ADR-025c` strings) and validated JSON-LD preview. |

- **UI Highlights:**
  - **3-Pane Wix Studio SEO Studio (`/admin/seo`):**
    - Left `<aside>`: Active Locales list, Content-Type SEO Templates, and Sitemap/Robots health summary.
    - Center `<section>`: **Live Google Search Card Preview** (Desktop/Mobile toggle, real-time breadcrumb URL, title truncation preview, meta description preview, semantic `<progress>` length meters with `tabular-nums`, and formatted `<pre><code>` JSON-LD preview).
    - Right `<aside>`: `<fieldset>` Inspector for title/description template tokens (`{{title}}`, `{{site_name}}`, `{{excerpt}}`), `robots_directive`, OG image picker (wired to `5C` Media Vault), and structured `Article`/`Product`/`Book`/`FAQ` schema editor.
  - **Side-by-Side Locale Switcher (Entry Editor & `/admin/seo`):** Displays source default-locale content in a read-only reference column next to the target-locale editor, with `Needs Update` translation drift pills and `hreflang` coverage badges.

---

## 8. Milestone 5F (`v1.13.0`) — Studio Post Editor, GrexBuilder Block Inserter, RankMath Live Grader, Demographic-Aware Co-Pilot, Conditional Theme Templates, `<dialog>` Popups & Competitor Studio

### 8.1 Reversible Migration `013`
- **Migration Files:**
  - `migrations/013_power_studio_editor.grab` (SQLite)
  - `migrations/013_power_studio_editor_postgres.grab` (PostgreSQL 18)
  - `migrations/013_power_studio_editor_mariadb.grab` (MariaDB)
  - `migrations/013_power_studio_editor.down.sql` (SQLite rollback)
  - `migrations/013_power_studio_editor_postgres.down.sql` (PostgreSQL 18 rollback)
- **Schema (`TEXT` + `BIGINT`, zero `VARCHAR(n)`):**

| Table | Key Columns & Constraints |
|---|---|
| `cms_post_blocks` | `id TEXT PRIMARY KEY`, `entry_id BIGINT NOT NULL REFERENCES entries(id) ON DELETE CASCADE`, `parent_block_id TEXT NULL`, `block_kind TEXT NOT NULL CHECK (block_kind IN ('paragraph','heading','quote','list','figure','code','grex_block','synced_component','query_loop','form_embed'))`, `block_ref_slug TEXT NOT NULL DEFAULT ''`, `attrs_json TEXT NOT NULL DEFAULT '{}'`, `content_text TEXT NOT NULL DEFAULT ''`, `sort_order BIGINT NOT NULL DEFAULT 0 CHECK (sort_order >= 0)`, `created_at_ms BIGINT NOT NULL CHECK (created_at_ms >= 0)`, `updated_at_ms BIGINT NOT NULL CHECK (updated_at_ms >= 0)` |
| `cms_editor_goals` | `entry_id BIGINT PRIMARY KEY REFERENCES entries(id) ON DELETE CASCADE`, `goal_kind TEXT NOT NULL DEFAULT 'educational_guide' CHECK (goal_kind IN ('newsletter_signup','product_sale','lead_form','educational_guide','thought_leadership'))`, `focus_keyword TEXT NOT NULL DEFAULT ''`, `cta_target_url TEXT NOT NULL DEFAULT ''`, `cta_label TEXT NOT NULL DEFAULT ''`, `demographic_role TEXT NOT NULL DEFAULT ''`, `demographic_level TEXT NOT NULL DEFAULT 'general' CHECK (demographic_level IN ('beginner','intermediate','executive','technical','general'))`, `demographic_industry TEXT NOT NULL DEFAULT ''`, `demographic_pain_point TEXT NOT NULL DEFAULT ''`, `featured_media_id BIGINT NULL REFERENCES media(id) ON DELETE SET NULL`, `score_total BIGINT NOT NULL DEFAULT 0 CHECK (score_total BETWEEN 0 AND 100)`, `score_hook BIGINT NOT NULL DEFAULT 0 CHECK (score_hook BETWEEN 0 AND 25)`, `score_readability BIGINT NOT NULL DEFAULT 0 CHECK (score_readability BETWEEN 0 AND 25)`, `score_seo_links BIGINT NOT NULL DEFAULT 0 CHECK (score_seo_links BETWEEN 0 AND 25)`, `score_cta_goal BIGINT NOT NULL DEFAULT 0 CHECK (score_cta_goal BETWEEN 0 AND 25)`, `flesch_kincaid_bps BIGINT NOT NULL DEFAULT 0 CHECK (flesch_kincaid_bps >= 0)`, `word_count BIGINT NOT NULL DEFAULT 0 CHECK (word_count >= 0)`, `updated_at_ms BIGINT NOT NULL CHECK (updated_at_ms >= 0)` |
| `cms_ai_copilot_snapshots` | `id TEXT PRIMARY KEY`, `entry_id BIGINT NOT NULL REFERENCES entries(id) ON DELETE CASCADE`, `block_id TEXT NOT NULL DEFAULT ''`, `provider TEXT NOT NULL CHECK (provider IN ('ollama_qwen4','deterministic_playbook'))`, `prompt_summary TEXT NOT NULL DEFAULT ''`, `before_blocks_json TEXT NOT NULL`, `after_blocks_json TEXT NOT NULL`, `before_sha256 TEXT NOT NULL`, `after_sha256 TEXT NOT NULL`, `status TEXT NOT NULL DEFAULT 'applied' CHECK (status IN ('preview','applied','reverted'))`, `created_by BIGINT NULL REFERENCES users(id) ON DELETE SET NULL`, `created_at_ms BIGINT NOT NULL CHECK (created_at_ms >= 0)`, `reverted_at_ms BIGINT NOT NULL DEFAULT 0 CHECK (reverted_at_ms >= 0)` |
| `cms_theme_template_rules` | `id TEXT PRIMARY KEY`, `theme_slug TEXT NOT NULL`, `slot_kind TEXT NOT NULL CHECK (slot_kind IN ('header','footer','single_post','single_product','archive_grid','error_404'))`, `template_part_slug TEXT NOT NULL`, `label TEXT NOT NULL`, `conditions_json TEXT NOT NULL DEFAULT '{}'`, `priority BIGINT NOT NULL DEFAULT 100 CHECK (priority >= 0)`, `is_active BIGINT NOT NULL DEFAULT 1 CHECK (is_active IN (0,1))`, `created_by BIGINT NULL REFERENCES users(id) ON DELETE SET NULL`, `created_at_ms BIGINT NOT NULL CHECK (created_at_ms >= 0)`, `updated_at_ms BIGINT NOT NULL CHECK (updated_at_ms >= 0)` |
| `cms_popups` | `id TEXT PRIMARY KEY`, `slug TEXT UNIQUE NOT NULL`, `title TEXT NOT NULL`, `presentation TEXT NOT NULL DEFAULT 'modal' CHECK (presentation IN ('modal','drawer_right','drawer_left','banner_bottom'))`, `trigger_kind TEXT NOT NULL DEFAULT 'delay' CHECK (trigger_kind IN ('delay','scroll_pct','exit_intent','button_click'))`, `trigger_value BIGINT NOT NULL DEFAULT 5 CHECK (trigger_value >= 0)`, `frequency_cap TEXT NOT NULL DEFAULT 'once_per_day' CHECK (frequency_cap IN ('every_visit','once_per_session','once_per_day','once_ever'))`, `form_id TEXT NULL REFERENCES cms_forms(id) ON DELETE SET NULL`, `headline TEXT NOT NULL DEFAULT ''`, `body_text TEXT NOT NULL DEFAULT ''`, `cta_label TEXT NOT NULL DEFAULT ''`, `cta_url TEXT NOT NULL DEFAULT ''`, `visibility_rules_json TEXT NOT NULL DEFAULT '{}'`, `status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','archived'))`, `created_by BIGINT NULL REFERENCES users(id) ON DELETE SET NULL`, `created_at_ms BIGINT NOT NULL CHECK (created_at_ms >= 0)`, `updated_at_ms BIGINT NOT NULL CHECK (updated_at_ms >= 0)` |
| `cms_competitor_sources` | `id TEXT PRIMARY KEY`, `domain TEXT NOT NULL`, `feed_url TEXT UNIQUE NOT NULL`, `feed_kind TEXT NOT NULL DEFAULT 'sitemap' CHECK (feed_kind IN ('sitemap','rss','atom'))`, `label TEXT NOT NULL`, `last_fetch_status TEXT NOT NULL DEFAULT 'pending' CHECK (last_fetch_status IN ('pending','ok','error'))`, `last_fetch_at_ms BIGINT NOT NULL DEFAULT 0 CHECK (last_fetch_at_ms >= 0)`, `discovered_count BIGINT NOT NULL DEFAULT 0 CHECK (discovered_count >= 0)`, `ad_angles_json TEXT NOT NULL DEFAULT '[]'`, `content_sha256 TEXT NOT NULL DEFAULT ''`, `created_by BIGINT NULL REFERENCES users(id) ON DELETE SET NULL`, `created_at_ms BIGINT NOT NULL CHECK (created_at_ms >= 0)`, `updated_at_ms BIGINT NOT NULL CHECK (updated_at_ms >= 0)` |
| `cms_keyword_opportunities` | `id TEXT PRIMARY KEY`, `source_id TEXT NULL REFERENCES cms_competitor_sources(id) ON DELETE SET NULL`, `keyword TEXT UNIQUE NOT NULL`, `opportunity_score BIGINT NOT NULL DEFAULT 50 CHECK (opportunity_score BETWEEN 0 AND 100)`, `competition_score BIGINT NOT NULL DEFAULT 50 CHECK (competition_score BETWEEN 0 AND 100)`, `band TEXT NOT NULL DEFAULT 'amber' CHECK (band IN ('green','amber','red'))`, `target_intent TEXT NOT NULL DEFAULT 'informational' CHECK (target_intent IN ('informational','commercial','transactional','navigational')), `recommended_angle TEXT NOT NULL DEFAULT ''`, `linked_entry_id BIGINT NULL REFERENCES entries(id) ON DELETE SET NULL`, `created_at_ms BIGINT NOT NULL CHECK (created_at_ms >= 0)`, `updated_at_ms BIGINT NOT NULL CHECK (updated_at_ms >= 0)` |

- **Indexes:** `idx_cms_post_blocks_entry(entry_id, sort_order)`, `idx_cms_editor_goals_score(score_total, updated_at_ms)`, `idx_cms_ai_copilot_entry(entry_id, created_at_ms)`, `idx_cms_theme_rules_slot(theme_slug, slot_kind, priority)`, `idx_cms_popups_status(status, updated_at_ms)`, `idx_cms_competitor_sources_fetch(last_fetch_at_ms)`, `idx_cms_keyword_opp_band(band, opportunity_score)`.
- **`.down.sql` Rollback:** Drops all seven indexes and `cms_keyword_opportunities`, `cms_competitor_sources`, `cms_popups`, `cms_theme_template_rules`, `cms_ai_copilot_snapshots`, `cms_editor_goals`, `cms_post_blocks` inside `BEGIN; ... COMMIT;`.

### 8.2 Distraction-Free Google Docs-Style Semantic Post Canvas & GrexBuilder Block Inserter
- **Pure Semantic HTML5 Canvas (`divCount === 0`, `innerHTMLWriteCount === 0`, zero inline `style=""`):**
  - Renders an uncluttered, centered Google Docs-style editing surface built strictly from `<main>`, `<header>`, `<article>`, `<section>`, `<blockquote>`, `<figure>`, `<figcaption>`, `<p>`, `<h2>`–`<h4>`, `<ol>`/`<ul>`/`<li>`, and `<pre><code>`.
  - **Sticky Formatting Toolbar:** Top-pinned semantic `<menu>` / `<nav aria-label="Post formatting toolbar">` with single-source `createElementNS` SVG icons (`public/admin/icons.js`), Undo/Redo, Heading/Paragraph/Quote/List transforms, Link & Dynamic Data Tag picker, and Live Preview / Editorial Submit (`5B`) actions.
- **Gutenberg-Style `/` Slash-Command & `+` Block Inserter:**
  - Pressing `/` at the start of an empty block or activating the inline `+` button opens an accessible `role="listbox"` block inserter supporting full keyboard navigation (`ArrowUp`, `ArrowDown`, `Enter`, `Escape` focus restoration) across four block families:
    1. **Custom GrexBuilder Blocks:** Loaded strictly from validated `themes/<active>/blocks.json` + `grex.elements.json` manifests (zero `<div>`, zero arbitrary scripts).
    2. **Global Synced `<grab-component>` Blocks:** Inserts reusable synced components (`synced_components` from Milestone `v1.6.0`), recording `synced_component_usages` and rendering live previews.
    3. **Visual Query Loops:** Inserts allowlisted `query_loops` (`v1.6.0`) directly inside posts/pages.
    4. **Forms (`5A`):** Inserts published `cms_forms` (`v1.8.0`) as live semantic `<form><fieldset>` blocks.
  - Block saves compile deterministically into sanitized `entries.body_html` and create immutable `5B` `cms_entry_revisions` snapshots.

### 8.3 Right-Hand Studio Inspector (`Featured Image`, `Dynamic Data Tags`, `Post Structure Outline`)
- **Featured Image Card:** Wired directly to the Smart Media Vault (`5C` `cms_media_asset_meta`), displaying the active WebP thumbnail, exact `(focal_x_bps, focal_y_bps)` coordinates (`tabular-nums`), and an enforced WCAG `alt_text` / `is_decorative` badge (`422` pre-publish warning if missing).
- **Dynamic Data Tags:** Contextual click-or-keyboard tag inserter supporting allowlisted bindings (`{author.name}`, `{product.price_cents}`, `{entry.published_date}`, `{site.name}`, `{entry.reading_minutes}`) evaluated safely with context-aware escaping and `ADR-025c` exact string formatting.
- **Live Clickable Post Structure Outline:** Real-time heading (`H1`–`H4`) and embedded block tree (`<nav aria-label="Post structure outline">`) showing live word count, reading time (`tabular-nums`), and instant scroll/focus jump to any block in `<article>`.

### 8.4 Real-Time RankMath-Style `0–100` SEO, Readability & Goal-Alignment Meter (`internal/power/studio`)
- **Statement Budget:** `<= 12` consolidated mode-multiplexed statements on `power_db`.
- **Exact `int64` Scoring Engine (`internal/power/studio/grader.go`):**
  - Zero `float64` in API payloads; emits integer subscores (`0–25` each, total `0–100`), `ADR-025c` base-10 wire strings, and `flesch_kincaid_bps` (`0..10000` basis points):
    1. **Title & Hook (`0–25`):** Focus keyword presence, optimal length (`40–60` chars), opening hook strength, and duplicate-heading avoidance.
    2. **Flesch-Kincaid Readability (`0–25`):** Pure `int64` syllable/word/sentence formula, short-paragraph cadence (`<= 120` words/paragraph), transition cues, and passive-voice ratio bounds.
    3. **On-Page SEO & Links (`0–25`):** Clean H2/H3 structure, internal/external link coverage, meta title/description bounds, and `5C` image alt-text compliance.
    4. **CTA Goal Alignment (`0–25`):** Verifies alignment between `cms_editor_goals.goal_kind` (`newsletter_signup`, `product_sale`, `lead_form`, `educational_guide`, `thought_leadership`), embedded `5A` Form / Product CTA / target URL, and closing call-to-action placement.
  - Visualized in the right `<aside>` via a single-source `createElementNS` `0–100` radial ring (`createHealthRing`) and 4 semantic `<progress>` pillar bars (`tabular-nums`).

### 8.5 Demographic-Aware & Goal-Driven Grex AI Writing Co-Pilot
- **Goal & Target Reader Setup Card:** Lets the author define **Entry Title**, **Goal** (`goal_kind` + `cta_target_url` + `cta_label`), and **Target Reader Demographic** (`demographic_role`, `demographic_level`, `demographic_industry`, `demographic_pain_point`) persisted in `cms_editor_goals`.
- **Section-by-Section Contextual Suggestions:** Analyzes the active block, surrounding outline, `grex_site_memory` (`v1.7.0` brand voice & forbidden terms), and target reader demographic to propose targeted headline hooks, opening paragraphs, transition bridges, FAQ/proof blocks, and goal-aligned CTAs.
- **Offline Ollama `qwen4` + Deterministic Playbook Engine:**
  - When enabled, calls local **Ollama (`qwen4`)** strictly via `GRAB-E402` loopback allowlist (`http://127.0.0.1:11434/api/generate`), never leaking site secrets or PII.
  - Automatically falls back to (or runs directly in) a fast, deterministic **Offline Playbook Engine** (`internal/power/studio/copilot.go`) so offline/CI/air-gapped environments receive structured, demographic-tailored suggestions with zero network dependency.
- **1-Click Undo & `SHA-256` Snapshot Protection:**
  - Applying any AI suggestion records `before_blocks_json`, `after_blocks_json`, `before_sha256`, and `after_sha256` inside `cms_ai_copilot_snapshots` (plus an incremental `5B` `cms_entry_revisions` entry).
  - Clicking **1-Click Undo** (`POST /api/admin/entries/:id/studio/copilot/:snap_id/undo`) atomically restores `before_blocks_json` (verifying `before_sha256`), marks the snapshot `reverted`, and refreshes the RankMath live meter.

### 8.6 Theme Builder Template Assignment & Conditional Template-Part Swapping (`/admin/theme-templates`)
- **Reusable Template Parts:** Assigns active-theme template parts (`Header`, `Footer`, `Single Post`, `Single Product/Book`, `Archive Grid`, `404 Page`) with priority-ordered server-evaluated conditional display rules (`cms_theme_template_rules`).
- **Examples:** *"Use `Header-Checkout` on `/checkout` and `/cart`"* or *"Use `Single-Book-Prison` when `product.inmate_eligible == true`"*.
- **Zero Hidden DOM Leaks & Exclusive Active Theme:** Conditions evaluate strictly server-side (`internal/nextgen/visibility` Ruleset evaluator) before rendering HTML; unselected template parts never emit hidden markup, and inactive themes remain 100% inert (`GRABLAB-EXPERT.md` §2).

### 8.7 Semantic `<dialog>` Popup & Slide-In Drawer Builder (`/admin/popups`)
- **Native HTML5 `<dialog>` Overlays & Drawers:** Renders accessible modal overlays, right/left slide-in drawers, and bottom banners strictly with `<dialog>`, `<section>`, `<header>`, `<article>`, and `<form>` (zero `<div>` soup, zero inline `style=""`, `Escape` focus restoration).
- **Visual Triggers & Frequency Caps:** Supports `On Page Load Delay` (seconds), `Scroll Percentage` (`0..100`%), `Exit Intent`, and `Button Click`, paired with frequency caps (`every_visit`, `once_per_session`, `once_per_day`, `once_ever`) and server-evaluated `visibility_rules_json`.
- **Direct Visual Forms (`5A`) Wiring:** Binds `cms_popups.form_id` directly to any published `cms_forms` record for spam-hardened email/newsletter capture and webhook delivery without duplicating form submission logic.

### 8.8 Competitor & Keyword Opportunity Studio (`/admin/competitors`)
- **SSRF-Safe Sitemap & RSS Watcher:** Polls competitor `sitemap.xml` and RSS/Atom feeds strictly through `GRAB-E402` public `https://` allowlists (blocking private/loopback/metadata IPs and `http://` in production) and computes deterministic `content_sha256` change digests.
- **Public Ad Copy / Screenshot Angle Analyzer & Opportunity Matrix:** Captures structured public messaging angles (`ad_angles_json`) and scores target keywords in `cms_keyword_opportunities` using exact `int64` `0–100` Opportunity & Competition scores (`ADR-025c` base-10 wire strings) classified into **Green / Amber / Red** bands, wired directly into the Google Docs-style post studio's Focus Keyword & Outline panels.

### 8.9 API Contracts & UI Blueprint
| Method & Route | Auth / Cap | Behavior & Guardrails |
|---|---|---|
| `GET /admin/entries/:id/studio` | `admin`, `editor`, `author` (own) | Renders the distraction-free Google Docs-Style Studio Post Editor (`divCount === 0`, `innerHTMLWriteCount === 0`, zero `style=""`). |
| `GET/PUT /api/admin/entries/:id/studio` | `admin`, `editor`, `author` (own) + CSRF | Reads or atomically saves `cms_post_blocks` + `cms_editor_goals`, recompiles sanitized `entries.body_html`, writes a `5B` revision, and returns updated `int64` RankMath scores. |
| `POST /api/admin/entries/:id/studio/grade` | `admin`, `editor`, `author` (own) + CSRF | Evaluates live RankMath `0–100` score + per-pillar checklist without mutating DB state. |
| `POST /api/admin/entries/:id/studio/copilot/suggest` | `admin`, `editor`, `author` (own) + CSRF | Generates section-by-section demographic-aware suggestions via Ollama `qwen4` or deterministic playbook. |
| `POST /api/admin/entries/:id/studio/copilot/apply` | `admin`, `editor`, `author` (own) + CSRF | Applies a previewed suggestion, stores `before_sha256`/`after_sha256` in `cms_ai_copilot_snapshots`, and updates `cms_post_blocks`. |
| `POST /api/admin/entries/:id/studio/copilot/:snap_id/undo` | `admin`, `editor`, `author` (own) + CSRF | 1-click restores `before_blocks_json` verified by `before_sha256` and invalidates `use cache`. |
| `GET /admin/theme-templates` | `admin`, `editor` | Conditional Template-Part Assignment Studio (`Header`, `Footer`, `Single Post`, `Single Product/Book`, `Archive Grid`, `404`). |
| `GET/POST/PUT/DELETE /api/admin/theme-templates` | `admin`, `editor` + CSRF | CRUD for `cms_theme_template_rules` with server-evaluated condition validation and `use cache` epoch invalidation. |
| `GET /admin/popups` | `admin`, `editor` | Semantic `<dialog>` Popup & Slide-In Drawer Builder + Visual Forms (`5A`) connector. |
| `GET/POST/PUT/DELETE /api/admin/popups` | `admin`, `editor` + CSRF | CRUD for `cms_popups` (`modal`/`drawer_right`/`drawer_left`/`banner_bottom`, triggers, frequency caps, `5A` `form_id` binding). |
| `GET /admin/competitors` | `admin`, `editor` | Competitor `sitemap.xml`/RSS Watcher, Public Ad Angle Analyzer & Green/Amber/Red Keyword Opportunity Matrix. |
| `GET/POST/DELETE /api/admin/competitors` & `/sync` | `admin`, `editor` + CSRF | Manages `cms_competitor_sources` (`GRAB-E402` validated) and updates `cms_keyword_opportunities` (`int64` scores + Green/Amber/Red bands). |

---

## 9. Cross-Milestone Verification, Release & Visual Approval Gates

Every milestone (`5A` through `5F`) ships sequentially as its own verified `MINOR` release (`v1.8.0` -> `v1.9.0` -> `v1.10.0` -> `v1.11.0` -> `v1.12.0` -> `v1.13.0`) and MUST pass **100%** of these gates before promotion:

1. **Native Windows Gate (`CGO_ENABLED=0`):**
   - `CGO_ENABLED=0 go test -count=1 ./...` (covering Go packages `internal/power/*`, SQLite `modernc.org/sqlite` execution, PostgreSQL 18 schema parity + `.down.sql` reversibility checks, and exact `int64` / `ADR-025c` vector tests).
   - `grab check --platform-config grab.platform.json src/app.grab` + canonical `grab format` byte-for-byte parity across all `.grab` files.
   - Automated prepared-statement ceiling check confirming `db <= 127` and `power_db <= 128`.
   - `node --test tests/*.test.js` + per-milestone DOM & WCAG AA/AAA audits (`tests/power_5a_dom_audit.mjs` .. `tests/power_5f_dom_audit.mjs` verifying `divCount === 0`, `innerHTMLWriteCount === 0`, `inlineStyleCount === 0`, `createElementNS` SVG icons, full keyboard navigation + focus restoration, and Light + Dark contrast).
   - Python end-to-end suites (`tests/release_v100_test.py` .. `tests/release_v1130_test.py`, verifying zero regression on `v1.0`–`v1.7` contracts).
2. **Cross-OS Ubuntu 24.04 WSL Gate (`CGO_ENABLED=0`):**
   - `CGO_ENABLED=0 GOOS=linux go build ./...`
   - `wsl -d Ubuntu-24.04 -- bash -lc "cd /mnt/c/Development/grablab-cms.progress && CGO_ENABLED=0 go test -count=1 ./... && python3 tests/release_v1x0_test.py"`
3. **Mandatory Owner Visual Approval Gate (`ADR-027c`):**
   - Live Light & Dark screenshots of each new Shopify Polaris / Wix Studio interface reviewed and explicitly approved by the project owner **before** any permanent `git commit`, `git tag`, or `git push`.
4. **Release Packaging & Dual-Repo Promotion:**
   - Generate `specifications/VIBE-RUN-SUMMARY-XXX.pdf` (with all 3 required sections and color-coded ecosystem pills), `docs/releases/pdf/GrabLab-CMS-v1.x.0-Guide.pdf`, and SemVer Ecosystem Compatibility Matrix release notes.
   - Run `C:\Development\grab.progress\scripts\sync-notebook-sources.ps1` and promote verified tags only upon explicit owner approval.

---

## 10. Confirmed Owner Decisions (`Q1–Q5`) & Approval Record

The project owner reviewed and approved all five defaults on **2026-12-06**:

- **Q1 (Webhooks — `5A`):** Confirmed — Automatically retry failed webhooks up to **3 times** with exponential backoff, paired with a manual **Replay Webhook** button in the Submissions Drawer.
- **Q2 (Media & Storage — `5C`):** Confirmed — Keep **`320 / 640 / 1024 / 1600 px`** WebP defaults and **local storage by default**, with S3 / Backblaze B2 strictly opt-in via `.env`.
- **Q3 (Editorial Approval — `5B`):** Confirmed — Always require an **Editor** or **Admin** to approve/publish an **Author's** draft (`draft -> in_review -> approved -> scheduled -> published`).
- **Q4 (Locale URLs — `5E`):** Confirmed — Keep primary default language (`en`) at clean root URLs (`/about`) and prefix added languages (`/es/about`, `/fr/about`).
- **Q5 (Build Order & Safe Updater — `5A`–`5F`):** Confirmed — Build, verify, and visually review **one milestone at a time** (`5A -> 5B -> 5C -> 5D -> 5E -> 5F`), and include a **1-Click Safe GrabLab Updater** (`/admin/updates` checking `urbanspress/grablab-cms.stable`, verifying `SHA256SUMS.txt`, creating an automatic `SHA-256` + `.down.sql` backup snapshot, and supporting 1-click rollback) in **Milestone 5E (`v1.12.0`)**.

---

### Sign-Off Status
- **Current Status:** `Approved` (`5A`–`5E`, `2026-12-06`) — Milestone `5A` (`v1.8.0`) verified; Milestone `5B` (`v1.9.0`) active; Milestones `5C`–`5E` execute sequentially after each preceding milestone passes Windows + Ubuntu 24.04 WSL gates and Owner Visual Approval; Milestone `5F` (`v1.13.0`) appended for sequential execution after `5E`.
