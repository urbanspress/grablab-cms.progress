# GrabLab CMS Roadmap

**Repositories:** `urbanspress/grablab-cms.progress` (active development) / `urbanspress/grablab-cms.stable` (verified releases)  
**Platform Runtimes:** GRAB `v1.1.0` + Grex JS `v1.0.0`

**Status Labels:**
- **Draft / In Review** — Specification drafted; awaiting owner approval before code implementation.
- **Approved** — Authorized by project owner for implementation.
- **Complete** — Implemented, `grab check` clean, 100% tests passing, and walkthrough guide generated.
- **Planned** — Upcoming milestone in the GrabLab CMS sequence.

---

## `v0.1` — Core Content Types, Custom Fields, Pretty Permalinks & 301 Slug History

**Status:** Complete (`specifications/GRABLAB-SPEC-001.md`)

Scope:
- `use data` schema & migrations for `site_settings`, `content_types`, `field_definitions`, `entries`, `slug_history`, and `themes` (SQLite-first, MariaDB/PostgreSQL-compatible, exact `GrabDecimal`/`GrabInteger` types).
- Content Type & Custom Field registry (built-in `page` and `post` plus user-defined types and typed custom fields).
- WordPress-style pretty permalink router (`/:slug` and type patterns like `/blog/:slug`) with reserved system-prefix protection (`/admin`, `/api`, `/static`, `/_health`, `/_ready`) and automatic `301 Moved Permanently` redirect history on slug changes.
- `theme.json` exclusive theme manifest contract & atomic single-active-theme switching.
- `use cache` invalidation keys for entries, routes, and active theme state.

---

## `v0.2` — Exclusive Theme Engine, Template Parts, Native Hooks/Filters & Query Loop Engine

**Status:** Complete (`specifications/GRABLAB-SPEC-002.md`)

Scope:
- **Exclusive Theme Engine:**
  - Safe coded theme import (`.grab` + `.grab.html` + `Grex JS v1.0.0` static assets via `server.asset` and `themes/<slug>/theme.json` validation).
  - First-class **Grex Visual Theme Contract** so **Step 3 (Grex Theme Builder)** installs as a selectable theme that disables any prior theme and takes 100% exclusive template rendering control (`home`, `single`, `archive`, `header`, `footer`, `404`, `search`).
- **Template Parts:** Reusable `header`, `footer`, `sidebar`, and partial `.grab.html` / Grex sections.
- **Native Hooks & Filters:** Deterministic core `.grab` lifecycle hooks/filters (e.g., `before_render`, `after_save_entry`, `head_meta`, `footer_scripts`) without third-party plugins.
- **Query Loop Engine:** Declarative, prepared-SQL query loops for archives, recent posts, filtered custom content types, and pagination.

---

## `v0.3` — Users, Roles/Capabilities, Auth & CSRF-Protected Admin Dashboard

**Status:** Complete (`specifications/GRABLAB-SPEC-003.md`)

Scope:
- `users`, `sessions`, and role/capability tables (`admin`, `editor`, `author`, `viewer`) with secure password hashing and session cookies (`HttpOnly`, `SameSite=Lax`, `Secure`).
- CSRF-protected Admin Dashboard built with `.grab.html` and `Grex JS v1.0.0` reactive components (`ForEach`, `Form`, `Tabs`, `Modal`, `createTheme`).
- **1-Click Theme / Grex Switcher:** Visual Themes dashboard allowing site owners to switch between installed coded themes and the **Grex Theme Builder** visual theme with instant atomic deactivation of the prior theme.
- **Optional Built-In OAuth2/PKCE Social Login Toggle:** Disabled by default (`0` social buttons rendered and `0` outbound network calls until enabled); administrators can toggle individual providers (**Google**, **GitHub**, **Discord**, **Apple**) in Admin Settings with encrypted/env-backed Client ID & Secret, `state` + PKCE verifier protection, verified email account linking, and strict Grisp `--allow-net` domain allowlists.
- Content editor, custom type/field manager, and permalink/redirect inspector.

---

## `v0.4` — Media Library, Menus, Taxonomies & `grab mcp` CMS Tools

**Status:** Complete (`v0.4.0`, `specifications/GRABLAB-SPEC-004.md`)

Scope:
- **Media Library:** Confined uploads under writable media mounts, MIME/extension allowlists, metadata (`alt`, dimensions), and cache-busted serving (`--read-only` root compatible).
- **Navigation Menus:** Ordered multi-level menu builder bound to active theme `header`/`footer` slots.
- **Taxonomies:** Categories, tags, and custom hierarchical/flat taxonomies with pretty archive permalinks.
- **`grab mcp` CMS Tools:** Schema/content-type/route inspection helpers so **Step 4 (`groxy-ai`)** can scaffold content types, entries, and Grex layouts safely.

---

## `v1.0.0` — Production CMS Release (`v1.0.1` Hardening Patch Current)

**Status:** Complete (`v1.0.1`, `specifications/GRABLAB-SPEC-100.md`)

Scope:
- `v1.x` contract stability freeze across `001`–`003` database migrations (SQLite, PostgreSQL, and MariaDB parity), `theme.json` Exclusive Active Theme manifests (`coded` & `visual`), native Hooks & Filters API, `query_entries` + `use cache` invalidation, `grab mcp` CMS tool schemas, and `--read-only` container deployment.
- Full `v1.0.0` end-to-end production hardening & release verification (`tests/release_v100_test.py`): fresh clean SQLite install (`001 -> 002 -> 003` & direct `003`), `seed.grab`, `/setup` lock, full content/decimal/media/taxonomy/301-history/menu/cache/MCP/exclusive-theme-switch lifecycle, repo-wide `grab check` + canonical `grab format`, and zero wrapper-`<div>` validation.
- Hardened `--read-only` Docker Compose / Grisp production deployment template (`deploy/docker-compose.yml` + `deploy/README.md`) with scoped writable `storage/`, `uploads/`, and `/static/grex/` mounts (`--allow-scripts`, `--allow-env`, `--allow-write`, `--workers` scaling docs), zero-secrets Git hygiene, and `docs/releases/pdf/GrabLab-v1.0.0-Guide.pdf`.
- **`v1.0.1` Pre-Step-4 Cross-Layer Audit Patch:** Added `/static/grex/grex.elements.json` parity bundle, `SPEC-100` MCP parameter aliases (`content_type_slug`, `body`, `excerpt`, `grex_layout`, `field_*`, `sort_*`, `page`/`per_page`, `location`) & JSON-RPC `-32602` codes, Grex Builder WCAG AA contrast/outline/CSS/tag parity, `301` redirect loop/reserved guards, and `docs/releases/pdf/GrabLab-v1.0.1-Guide.pdf`.

---

## `v1.1.0` — Zero-Plugin E-Commerce Core

**Status:** Approved & Frozen — Complete (`v1.1.0`, `specifications/GRABLAB-SPEC-110.md`, Revision 2; Stage 4 Pre-Release Cross-Layer Security & Contract Sign-Off `PASS`)

Scope:
- **Native Commerce Content Types & Additive Migration `004`:** `Product`, `Cart`, `Order`, `Coupon`, `Customer` with USD only (`"USD"`) using exact base-10 `ADR-025c` `GrabDecimal` (`"0.00"`) / `GrabInteger` wire types; physical (preserving USPS-only carrier rules for facility book shipments, plus out-of-band `lulu_direct`) and digital-download products; guest checkout enabled by default (with optional account creation).
- **Flat-Rate Shipping & Configurable Tax:** Store-configurable flat-rate shipping and basis-point tax tables (no live carrier/tax APIs; shipping untaxed in `v1.1.0`).
- **Commerce API & Native GRAB `v1.1.0` Security:** `POST /api/commerce/cart`, `/coupon/apply`, `/checkout`, and `/api/commerce/webhooks/payment` with CSRF, cart-scoped idempotency keys, GRAB `v1.1.0`'s native signed webhook verification (`deploy/grab.platform.commerce.json`), and `GRAB-E402` allowlisted HTTPS payment redirects without modifying frozen GRAB `v1.1.0`.
- **Abandoned-Checkout Hook:** `commerce:abandoned_checkout` event emitted only with explicit marketing opt-in (`marketing_opt_in: true` / `marketing_consent = 1`) for `Groxy AI v1.4.0` (`POST /api/groxy/commerce/recovery`) and `Plotific Press`; existing `v1.0.1` SEO/redirect core and product `slug_history` `301` redirects preserved intact.
- **Pure `Grex JS v1.0.0` Commerce Admin Views** (`divCount === 0`, `innerHTMLWriteCount === 0`, Light & Dark WCAG AA).
- *Note:* Stage 3 implementation and Stage 4 Pre-Release Cross-Layer Security & Contract Sign-Off (`PASS`) are complete; `v1.2.0` below extends this core with provider-specific webhook adapters and the email outbox.

### Re-Slotted Prior Scope (Version Slot To Be Decided By Project Owner)
**Status:** Partially Assigned — **SEO Redirect Manager (`/admin/redirects`)** is now formally scheduled in **Milestone 5D (`v1.11.0`)** under [`specifications/GRABLAB-POWER-SUITE-SPEC-001.md`](../specifications/GRABLAB-POWER-SUITE-SPEC-001.md); **Built-In Groxy AI SEO Assist (`groxy_assist_enabled`)** remains Planned (version slot TBD).

Scope:
- **SEO Redirect Manager (`/admin/redirects` -> Slotted into `v1.11.0` / Milestone 5D):**
  - Capability-gated admin UI and `/api/admin/redirects` CRUD endpoints (`X-CSRF-Token` + RBAC) to inspect all automatic `301 Moved Permanently` redirects generated from `slug_history` on slug renames.
  - Create, edit, toggle, and delete custom manual `301` / `302` redirects with strict cycle/loop prevention, reserved path protection (`/admin`, `/api`, `/static`, `/_health`, `/_ready`), and instant `use cache` invalidation.
- **Built-In Per-Entry & Per-Image Grex AI SEO Assist Toggle (`groxy_assist_enabled`):**
  - Native toggle baked into every content type editor (Posts, Products, Pages, Custom Types) and every Media Library image item.
  - When toggled ON, clicking **Publish** opens a **Pre-Publish SEO & Performance Grade Review Screen** before making the entry live, displaying `A+`–`F` / `0–100` scores across **On-Page SEO**, **Content & WCAG Accessibility**, **Performance & Clean DOM**, and **Off-Page / Internal Linking Readiness**, with two explicit actions:
    - **"Make This Live"**: Publishes the entry immediately as-is.
    - **🚀 "Let Groxy Boost This"** *(rocket icon button)*: Calls **Groxy AI** via `grab mcp` to automatically resolve flagged SEO, copy, internal-linking, `schema.org`, and missing `alt`-text issues, then shows a side-by-side diff + refreshed grades so the author always reviews and clicks **"Approve & Make This Live"** before anything goes public.
  - Authors can also trigger **Audit with Groxy** (or post-publish non-blocking `content:after_publish` checks) to receive safe, reviewable suggestions/draft diffs without silently overwriting live human copy.

---

## `v1.2.0` — Universal Commerce Webhooks (Stripe, PayPal, LemonSqueezy, Paddle) & Event-Triggered Email Queue

**Status:** Planned — Backwards-Compatible Minor Feature

Scope:
- **Universal Commerce Webhooks:** Signed ingestion endpoints for **Stripe**, **PayPal**, **LemonSqueezy**, and **Paddle** using constant-time HMAC-SHA256 verification (`use crypto`) and strict `event_id` idempotency against replay or duplicate processing.
- **Exact Money & Order Ledger (`ADR-025c`):** Records purchases, subscriptions, and refunds in a SQLite/PostgreSQL/MariaDB-compatible order/refund ledger using exact base-10 `GrabDecimal` amounts (zero floating-point drift).
- **Consent & Compliance Guardrails:** Enforces CAN-SPAM / GDPR unsubscribe tokens, explicit marketing consent flags, and suppression checks before queuing non-transactional messages.
- **Event-Triggered Transactional `email_outbox`:** Persistent outbox worker and lifecycle triggers for `commerce:purchase_completed`, `commerce:abandoned_checkout`, `commerce:subscription_renewed`, and `commerce:refund_issued`, pairing cleanly with Grex Theme Builder (`mode: "email"`) and Groxy AI (`v1.3.0`).

---

## `v1.3.0` — Opt-In "Talk to Groxy" Database & Store Consultant Tab (`groxy_db_consultant_enabled`)

**Status:** Planned — Backwards-Compatible Minor Feature

Scope:
- **Opt-In Consultant Tab (`groxy_db_consultant_enabled`):** Disabled by default; when enabled by a site administrator, exposes read-only live schema & dependency inspection (`SCHEMA-CONTEXT.md`, table/column metadata, row counts, active `ForEach` Query Loops, `slug_history` redirects, and order ledger references) to **Groxy AI** (`v1.5.0`).
- **Human-in-the-Loop Impact & Snapshot Gate:** Any schema migration or data adjustment proposed by the consultant requires an explicit plain-English **Impact & Risk Assessment** preview, single-use `approval_token` + `X-CSRF-Token` confirmation, and an automatic pre-migration snapshot before execution.

---

## `v1.4.0` — Author Mode Book & Series Publishing Module + Embedded Bestseller Radar

**Status:** Approved & Frozen — Complete (`v1.4.0`, [`specifications/GRABLAB-SPEC-140.md`](../specifications/GRABLAB-SPEC-140.md); Owner approved 2026-11-17; Stage 2 & Stage 4 Cross-Layer Security & Contract Sign-Off `PASS`) — *Backwards-Compatible Minor Feature*

Scope:
- **Additive Migration `005` & Native Author Content Types:** First-class `Author`, `Series`, `Book`, and `Chapter` schemas (`SQLite`, `PostgreSQL`, `MariaDB` parity) with exact `ADR-025c` `GrabDecimal` (`"0.00"`) / `GrabInteger` wire types, validated `ISBN-13` / `ASIN` identifiers, series reading-order indexing, sample chapter previews, and direct linkage to `v1.1.0` `products` + `product_digital_files` (DRM-free EPUB/PDF hashed `download_grants`) and `product_fulfillment` (`LULU-USPS-001` matte paperback + USPS-only carrier rules).
- **XSS-Safe `schema.org/Book` & `BookSeries` JSON-LD + `slug_history` 301 Redirects:** Automatic `</script>`-escaped `schema.org/Book` and `BookSeries` JSON-LD rendering on public `/books/:slug` and `/series/:slug` pages, preserving `slug_history` `301` redirects and `use cache` invalidation on title/slug edits.
- **Embedded Bestseller Radar & Genre Profit Panel (`Groxy AI v1.7.0` + `v1.8.0` Bridge):** Native `/admin/author/radar` view embedding `Groxy AI v1.8.0`'s Bestseller Radar (`POST /api/groxy/research/bestseller-radar`) and `Groxy AI v1.7.0`'s Multi-Genre Storytelling Brain + Hemingway Readability Auditor (`POST /api/groxy/author/generate` & `/readability-audit`) over `GRAB-E402` allowlisted origins so browser CMS authors can research high-margin genres, evaluate unit economics, and import draft `Series`/`Book`/`Chapter` outlines (`status: "draft"`) in one click.
- **Pure `Grex JS v1.0.0` Author & Reader Views:** Zero wrapper-`<div>` (`divCount === 0`, `innerHTMLWriteCount === 0`), Light & Dark WCAG AA (`>= 4.5:1`) admin dashboard + distraction-free Web Reader.
- **`v1.4.1` PostgreSQL 18 Query Compatibility Patch:** Rewrote `stmt_query_entries_by_term` (`src/app.grab`) using `WHERE EXISTS (...)` instead of `SELECT DISTINCT ... ORDER BY COALESCE(...)` for strict PostgreSQL 18 execution parity alongside SQLite and MariaDB, backed by multi-term deduplication tests in `tests/release_v140_test.py`.

---

## `v1.5.0` — Admin UI Polish & Universal User Profile Studio

**Approved & Frozen — Complete** · backwards-compatible MINOR · 2026-11-19. [Specification](../specifications/GRABLAB-SPEC-150.md) · [Owner walkthrough](releases/pdf/GrabLab-CMS-v1.5.0-Guide.pdf)

- **Header navigation.** Keep visible text on every menu link. Posts and Pages are the two owner-approved exceptions with decorative WordPress-style SVGs. The viewer menu contains only the text link to Profile.
- **Universal profile.** All four authenticated roles share six vertical tabs on `/admin/profile`: My Profile, Security, Notifications, Billing & Subscriptions, Data Export, and Delete Account. Each selected panel uses the responsive card grid. The two-tier admin header stays sticky. The cards expand in place without an internal scrollbar.
- The dark `.cms-fleetyu-header` uses the gold-to-plum gradient. Urbanist and the six selectable portraits ship locally. Profile cards share `.cms-profile-grid` and expand smoothly with keyboard or pointer input.
- The owner approved Light and Dark mode and the six-tab design. Stage 4 Pre-Release Cross-Layer Security & Contract Sign-Off (`PASS`). All static, DOM and Python gates passed.

---

## `v1.6.0` — Next-Gen Milestone 2: PostgreSQL 18 `pgx` Visual Query Loops, Conditional Visibility & Global Synced Components

**Status:** Draft / In Review ([`NEXTGEN-ECOSYSTEM-SPEC-001.md`](../../grab.progress/specifications/NEXTGEN-ECOSYSTEM-SPEC-001.md), `ADR-029b`; Backwards-Compatible `MINOR`)

Scope:
- **PostgreSQL 18 `pgx` Visual Query Loop Compiler (`POST /api/query/preview`):** Compiles declarative `query_descriptor` filters, sorts, and `WHERE EXISTS` taxonomy queries into strictly parameterized `$1..$N` SQL against allowlisted tables (`TEXT` columns, `int64` / `ADR-025c` exact numerics, bounded `limit <= 100`, zero client-supplied SQL).
- **Typed Dynamic Data Tags & Server-Side Conditional Visibility:** Context-aware escaped bindings and exact `int64` formatters paired with server-evaluated `visibility_rules` so hidden DOM fragments are never emitted to the client.
- **Global Synced `.grab` Components (`006_nextgen_components_postgres.grab` + paired `.down.sql`):** Adds `global_components` and `global_component_usages` tables, CRUD + usage + detach endpoints (`X-CSRF-Token` + RBAC), `ON DELETE RESTRICT` safety, and atomic `use cache` invalidation.

---

## `v1.7.0` — Next-Gen Milestone 4: Messages & Site Health Inbox, `0–100` Health Meter, `grex_site_memory` & One-Click "Preview & Fix"

**Status:** Implemented on `origin/main` (`NEXTGEN-ECOSYSTEM-SPEC-001.md` Milestone 4B, `ADR-029d`; Backwards-Compatible `MINOR` — `stable` promotion pending full `v1.6.0`+`v1.7.0` release sign-off)

Scope:
- **Additive PostgreSQL 18 Health & Memory Schema (`007_nextgen_health_memory_postgres.grab` + paired `.down.sql`):** Adds `site_health_audits`, `site_health_findings`, `admin_notifications`, and `grex_site_memory` tables (`TEXT` + `BIGINT`/`int64` columns).
- **Messages & Site Health Panel (`/admin/messages` + `#cms-notif-btn` Bell):** Streams scheduled Grex AI `0–100` Health & Readiness Scorecards into GrabLab's header notification dropdown and inbox using pure semantic HTML5 (`divCount === 0`, `innerHTMLWriteCount === 0`, zero inline `style=""`, single-source `createElementNS` SVG radial meter, Light/Dark WCAG AA).
- **Operator Brand Memory Controls & One-Click "Preview & Fix":** Exposes inspect/pin/edit/forget controls for `grex_site_memory` and bridges fixable audit findings into Grex AI Milestone 3's Blast-Radius, Sandbox Dry-Run, and `SHA-256` + `.down.sql` Snapshot Restore workflow.

---

# GrabLab CMS Power Suite (`v1.8.0` – `v1.13.0`)

> **Mandatory 2026 Visual UI Standard (Shopify Polaris + Wix Studio Aesthetic — Zero `<div>` Soup):**  
> All Milestone `5A`–`5F` admin interfaces reject legacy 2010s WordPress-style dense screens in favor of pure semantic HTML5 (`<header>`, `<nav>`, `<main>`, `<section>`, `<article>`, `<aside>`, `<dialog>`, `<fieldset>`, `<progress>`): **Elevated Bento Cards & Hairline Surfaces** (`1px` borders, `10px–12px` radii, `20px–28px` whitespace, Light + Dark WCAG AA/AAA), **3-Pane Wix Studio Visual Builders** (Left palette, Center live preview canvas, Right `<aside>` inspector for `5A`, `5D`, `5E`, and `5F`), and **Shopify Polaris `<dialog>`/`<aside>` Slide-Over Drawers** paired with color-coded status pills (`Published`, `Scheduled`, `Approved`, `In Review`, `Draft`) and `tabular-nums` alignment (`divCount === 0`, `innerHTMLWriteCount === 0`, zero inline `style=""`, single-source `createElementNS` SVG icons).

---

## `v1.8.0` — Milestone 5A: Visual Form Builder & Submission Workflows

**Status:** Approved — Implementation In Progress ([`specifications/GRABLAB-POWER-SUITE-SPEC-001.md`](../specifications/GRABLAB-POWER-SUITE-SPEC-001.md); Backwards-Compatible `MINOR`)

Scope:
- **Reversible Migration `008` (`cms_forms`, `cms_form_fields`, `cms_form_submissions`):** SQLite, PostgreSQL 18 (`TEXT` + `BIGINT`, zero `VARCHAR(n)`), and MariaDB parity with paired `.down.sql` rollbacks and dedicated `power_db` statement budget (`<= 12` statements, keeping `main` at `127/128`).
- **3-Pane Wix Studio Visual Form Builder & Semantic Renderer:** Left field palette, live interactive center `<form>`/`<fieldset>` preview canvas (`divCount === 0`), and right `<aside>` contextual field & webhook inspector.
- **Anti-Spam, 3x Retry Webhooks & Submissions Inbox (`/admin/forms`):** Honeypot + minimum dwell time + `cache.limit` per-IP rate limiting (`429`), `GRAB-E402` SSRF-safe signed webhook delivery with up to 3 automatic exponential-backoff retries + manual replay, and Shopify-style Submissions Inbox with `<dialog>` slide-over detail drawer and formula-safe CSV export.

---

## `v1.9.0` — Milestone 5B: Multi-Role Editorial & Approval Workflows

**Status:** Implemented & Verified in Working Tree — Awaiting Owner Visual Approval ([`specifications/GRABLAB-POWER-SUITE-SPEC-001.md`](../specifications/GRABLAB-POWER-SUITE-SPEC-001.md); Backwards-Compatible `MINOR`)

Scope:
- **Reversible Migration `009` (`cms_editorial_reviews`, `cms_entry_schedules`, `cms_entry_revisions`):** `TEXT` + `BIGINT` schema with `.down.sql` rollbacks across SQLite, PostgreSQL 18, and MariaDB.
- **Role-Gated State Machine & Leased Scheduler:** Enforces `draft -> in_review -> approved -> scheduled -> published` governance (`author` cannot self-approve/publish) with color-coded status pills and a multi-worker fenced/leased background publish & unpublish scheduler + deterministic cache invalidation.
- **Slide-Over Review Threads & Revision Diffs (`/admin/editorial`):** Anchored inline editorial comment drawer (`<dialog>`) with resolve/reopen controls plus semantic side-by-side revision diff viewer (`<ins>`/`<del>`) and non-destructive 1-click restore.

---

## `v1.10.0` — Milestone 5C: Smart Media & Digital Asset Vault

**Status:** Implemented & Verified in Working Tree — Awaiting Owner Visual Approval ([`specifications/GRABLAB-POWER-SUITE-SPEC-001.md`](../specifications/GRABLAB-POWER-SUITE-SPEC-001.md); Backwards-Compatible `MINOR`)

Scope:
- **Reversible Migration `010` (`cms_media_folders`, `cms_media_asset_meta`, `cms_media_variants`, `cms_download_tokens`):** Additive `TEXT` + `BIGINT` schema with `.down.sql` rollbacks and zero breaking changes to legacy `media`.
- **Offline `CGO_ENABLED=0` WebP Variants & Exact `int64` Focal-Point Picker:** Pure-Go responsive WebP variant generation (`320`, `640`, `1024`, `1600`), interactive `<figure>` + `<svg>` focal-point crosshair (`0..10000` basis points, zero inline `style=""`), and hardened mandatory WCAG alt-text `422` gate.
- **Polaris Asset Vault & Signed Download Links (`/admin/media`):** Card-grid asset browser with folder sidebar, slide-over `<dialog>` asset inspector, and SHA-256-hashed expiring/revokable download tokens (`/downloads/:token`) supporting both confined local storage and opt-in S3 / Backblaze B2 SigV4 pre-signed URLs.

---

## `v1.11.0` — Milestone 5D: Visual Menu, Navigation & Redirect Manager

**Status:** Implemented & Verified in Working Tree — Awaiting Owner Visual Approval ([`specifications/GRABLAB-POWER-SUITE-SPEC-001.md`](../specifications/GRABLAB-POWER-SUITE-SPEC-001.md); Backwards-Compatible `MINOR`)

Scope:
- **Reversible Migration `011` (`cms_menus`, `cms_menu_items`, `cms_redirects`, `cms_not_found_logs`):** `TEXT` + `BIGINT` schema with `.down.sql` rollbacks preserving full `v0.4` `menus` compatibility.
- **3-Pane Wix Studio Nested Menu Builder (`/admin/menus`):** Drag-and-drop + full keyboard (`Alt+Arrow`) nested tree builder (max depth `4`) with server-evaluated per-item Conditional Visibility (`internal/nextgen/visibility`) so hidden links never leak to HTML.
- **Redirect Engine & 404 Hit Monitor (`/admin/redirects`):** Manual `301`/`302` + automatic `slug_history` management with DFS cycle/loop prevention, reserved-prefix protection, atomic `hit_count` tracking, bounded 404 logger, and slide-over 1-click "Map 404 -> Redirect" drawer.

---

## `v1.12.0` — Milestone 5E: Multi-Language (`i18n`) Content & Automated SEO / Sitemap Engine + 1-Click Safe Updater

**Status:** Implemented & Verified in Working Tree (`v1.12.0` — Awaiting Owner Visual Approval + "Approve & Push"; [`specifications/GRABLAB-POWER-SUITE-SPEC-001.md`](../specifications/GRABLAB-POWER-SUITE-SPEC-001.md); Backwards-Compatible `MINOR`)

Scope:
- **Reversible Migration `012` (`cms_locales`, `cms_entry_localizations`, `cms_seo_templates`):** `TEXT` + `BIGINT` schema with `.down.sql` rollbacks and zero breaking changes to root default-locale URLs.
- **Side-by-Side Locale Switcher & `hreflang` Engine:** Root default locale (`en`) + prefixed active locales (`/:locale/:slug`), automatic `<html lang dir>`, canonical + reciprocal `<link rel="alternate" hreflang="...">` tags, and translation drift pills (`Needs Update`).
- **Automated `/sitemap.xml`, `/robots.txt` & 3-Pane SEO Studio (`/admin/seo`):** Dynamic XML sitemap with `xhtml:link` alternates (paginated `> 5,000` URLs), editable `/robots.txt`, live Google Search card preview with `<progress>` length meters (`tabular-nums`), and XSS-safe JSON-LD schema builders (`Article`, `Product`, `Book`, `FAQ`).
- **1-Click Safe GrabLab Updater (`/admin/updates`):** Admin-only release checker against `urbanspress/grablab-cms.stable` verifying `SHA256SUMS.txt`, creating an automatic `SHA-256` + `.down.sql` pre-update snapshot, and supporting 1-click rollback.

---

## `v1.13.0` — Milestone 5F: Studio Post Editor, GrexBuilder Block Inserter, RankMath Live Grader, Demographic Co-Pilot, Conditional Theme Templates, `<dialog>` Popups & Competitor Studio

**Status:** Draft / Queued After `v1.12.0` ([`specifications/GRABLAB-POWER-SUITE-SPEC-001.md`](../specifications/GRABLAB-POWER-SUITE-SPEC-001.md); Backwards-Compatible `MINOR`)

Scope:
- **Reversible Migration `013` (`cms_post_blocks`, `cms_editor_goals`, `cms_ai_copilot_snapshots`, `cms_theme_template_rules`, `cms_popups`, `cms_competitor_sources`, `cms_keyword_opportunities`):** `TEXT` + `BIGINT` schema with `.down.sql` rollbacks across SQLite, PostgreSQL 18, and MariaDB on the isolated `power_db` statement pool (`<= 12` statements).
- **Distraction-Free Google Docs-Style Semantic Post Canvas & GrexBuilder Block Inserter (`/admin/entries/:id/studio`):** Pure semantic HTML5 canvas (`<article>`, `<section>`, `<header>`, `<blockquote>`, `<figure>`, `divCount === 0`, `innerHTMLWriteCount === 0`, zero inline `style=""`) with sticky toolbar and keyboard-navigable `/` slash-command & `+` Gutenberg-style block inserter for **custom GrexBuilder blocks**, Global Synced `<grab-component>` blocks (`v1.6.0`), Visual Query Loops (`v1.6.0`), and Forms (`5A`).
- **Right-Hand Studio Inspector:** Featured Image card (wired to Smart Media Vault `5C` focal-point + WCAG alt-text gate), Dynamic Data Tags (`{author.name}`, `{product.price_cents}`, `{entry.published_date}`), and live clickable Post Structure Outline.
- **RankMath-Style Live `0–100` Meter & Demographic-Aware Grex AI Writing Co-Pilot:** Exact `int64` scoring across Title/Hook, Flesch-Kincaid Readability, On-Page SEO/Links, and CTA Goal Alignment (`0–25` each), paired with a Title + Goal + Target Reader Demographic setup card, section-by-section contextual suggestions (offline Ollama `qwen4` + deterministic playbook fallback), and 1-click Undo / `SHA-256` snapshots.
- **Theme Builder Template Assignment & Conditional Template-Part Swapping (`/admin/theme-templates`):** Reusable Template Parts (`Header`, `Footer`, `Single Post`, `Single Product/Book`, `Archive Grid`, `404 Page`) with server-evaluated conditional display rules (e.g., `Header-Checkout` on `/checkout` & `/cart`, `Single-Book-Prison` when `product.inmate_eligible == true`) and zero hidden DOM leaks.
- **Semantic `<dialog>` Popup & Slide-In Drawer Builder (`/admin/popups`):** Native HTML5 `<dialog>` overlays and drawers (zero `<div>` soup) with visual triggers (`On Page Load Delay`, `Scroll Percentage`, `Exit Intent`, `Button Click`), frequency caps (once per session/day), and direct wiring to Visual Forms (`5A`).
- **Competitor & Keyword Opportunity Studio (`/admin/competitors`):** `GRAB-E402` SSRF-safe competitor `sitemap.xml` / RSS feed watcher, public ad copy/screenshot angle analyzer, and `int64` Green/Amber/Red Keyword Opportunity & Competition Matrix wired directly into the Google Docs-style post studio.
