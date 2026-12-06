// What this file does: Unit tests for Milestone 5E i18n routing, hreflang, dynamic sitemaps/robots.txt, XSS-safe JSON-LD, SERP metrics, GRAB-E402 safe updater with SHA256SUMS.txt + snapshots, and 012 SQLite/PostgreSQL reversibility.
// What happens if deleted: `go test ./...` stops validating Milestone 5E i18n, SEO/Sitemap, and Safe Updater invariants.

package seo

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	_ "modernc.org/sqlite"
)

func setupSEOTestDB(t *testing.T) *sql.DB {
	t.Helper()
	dbPath := filepath.Join(t.TempDir(), "seo_test.db")
	db, err := sql.Open("sqlite", dbPath+"?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)")
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })

	stmts := []string{
		`PRAGMA foreign_keys = ON;`,
		`CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, role TEXT NOT NULL);`,
		`CREATE TABLE media (id INTEGER PRIMARY KEY, filename TEXT UNIQUE NOT NULL);`,
		`CREATE TABLE entries (id INTEGER PRIMARY KEY, slug TEXT NOT NULL, full_path TEXT UNIQUE NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft');`,
		`CREATE TABLE IF NOT EXISTS cms_locales (code TEXT PRIMARY KEY CHECK (length(code) BETWEEN 2 AND 16), label TEXT NOT NULL, native_label TEXT NOT NULL, url_prefix TEXT NOT NULL DEFAULT '', is_default BIGINT NOT NULL DEFAULT 0 CHECK (is_default IN (0,1)), is_rtl BIGINT NOT NULL DEFAULT 0 CHECK (is_rtl IN (0,1)), is_active BIGINT NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)), sort_order BIGINT NOT NULL DEFAULT 0, created_at_ms BIGINT NOT NULL, updated_at_ms BIGINT NOT NULL);`,
		`CREATE TABLE IF NOT EXISTS cms_entry_localizations (id TEXT PRIMARY KEY, entry_id BIGINT NOT NULL REFERENCES entries(id) ON DELETE CASCADE, locale_code TEXT NOT NULL REFERENCES cms_locales(code) ON DELETE RESTRICT, slug TEXT NOT NULL, full_path TEXT UNIQUE NOT NULL, title TEXT NOT NULL, body_html TEXT NOT NULL DEFAULT '', excerpt TEXT NOT NULL DEFAULT '', custom_fields_json TEXT NOT NULL DEFAULT '{}', meta_title TEXT NOT NULL DEFAULT '', meta_description TEXT NOT NULL DEFAULT '', canonical_url TEXT NOT NULL DEFAULT '', robots_directive TEXT NOT NULL DEFAULT 'index,follow', og_image_media_id BIGINT NULL REFERENCES media(id) ON DELETE SET NULL, schema_type TEXT NOT NULL DEFAULT 'Article' CHECK (schema_type IN ('Article','Product','Book','FAQ','FAQPage','None')), schema_override_json TEXT NOT NULL DEFAULT '{}', translation_status TEXT NOT NULL DEFAULT 'draft' CHECK (translation_status IN ('draft','in_review','published','needs_update')), source_sha256 TEXT NOT NULL DEFAULT '', published_at_ms BIGINT NOT NULL DEFAULT 0, created_at_ms BIGINT NOT NULL, updated_at_ms BIGINT NOT NULL, UNIQUE(entry_id, locale_code));`,
		`CREATE TABLE IF NOT EXISTS cms_seo_templates (id TEXT PRIMARY KEY, content_type_slug TEXT UNIQUE NOT NULL, title_template TEXT NOT NULL DEFAULT '{{title}} | {{site_name}}', description_template TEXT NOT NULL DEFAULT '{{excerpt}}', default_schema_type TEXT NOT NULL DEFAULT 'Article', default_robots TEXT NOT NULL DEFAULT 'index,follow', og_fallback_media_id BIGINT NULL REFERENCES media(id) ON DELETE SET NULL, updated_at_ms BIGINT NOT NULL);`,
		`CREATE TABLE IF NOT EXISTS cms_system_updates (id TEXT PRIMARY KEY, release_tag TEXT NOT NULL, source_repo TEXT NOT NULL DEFAULT 'urbanspress/grablab-cms.stable', release_url TEXT NOT NULL DEFAULT '', bundle_url TEXT NOT NULL DEFAULT '', checksums_url TEXT NOT NULL DEFAULT '', expected_sha256 TEXT NOT NULL DEFAULT '', verified_sha256 TEXT NOT NULL DEFAULT '', snapshot_id TEXT NOT NULL DEFAULT '', snapshot_sha256 TEXT NOT NULL DEFAULT '', snapshot_manifest_json TEXT NOT NULL DEFAULT '{}', down_sql_paths_json TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'checked' CHECK (status IN ('checked','staged','applied','rolled_back','failed')), error_message TEXT NOT NULL DEFAULT '', created_by BIGINT NULL REFERENCES users(id) ON DELETE SET NULL, created_at_ms BIGINT NOT NULL, applied_at_ms BIGINT NOT NULL DEFAULT 0, rolled_back_at_ms BIGINT NOT NULL DEFAULT 0, updated_at_ms BIGINT NOT NULL);`,
		`INSERT INTO users (id, email, role) VALUES (1, 'admin@example.com', 'admin');`,
		`INSERT INTO entries (id, slug, full_path, title, status) VALUES (10, 'about', '/about', 'About GrabLab', 'published');`,
	}
	for _, q := range stmts {
		if _, err := db.Exec(q); err != nil {
			t.Fatalf("exec %q: %v", q, err)
		}
	}
	return db
}

func TestLocaleValidationRoutingDriftAndRestrict(t *testing.T) {
	db := setupSEOTestDB(t)
	ctx := context.Background()

	if _, err := ValidateBCP47Locale("admin"); !errors.Is(err, ErrReservedLocalePrefix) {
		t.Fatalf("expected reserved prefix error for admin, got %v", err)
	}
	if _, err := ValidateBCP47Locale("bad_locale!"); !errors.Is(err, ErrInvalidLocaleCode) {
		t.Fatalf("expected invalid locale error, got %v", err)
	}
	codePT, err := ValidateBCP47Locale("pt-br")
	if err != nil || codePT != "pt-BR" {
		t.Fatalf("expected pt-BR canonicalization, got %q (%v)", codePT, err)
	}

	_, err = SaveLocaleSQLite(ctx, db, Locale{Code: "en", Label: "English", NativeLabel: "English", IsDefault: true, IsActive: true, SortOrder: 1}, 1733500000000)
	if err != nil {
		t.Fatalf("save en: %v", err)
	}
	esLoc, err := SaveLocaleSQLite(ctx, db, Locale{Code: "es", Label: "Spanish", NativeLabel: "Espanol", IsDefault: false, IsActive: true, SortOrder: 2}, 1733500000000)
	if err != nil || esLoc.URLPrefix != "es" {
		t.Fatalf("save es: %+v (%v)", esLoc, err)
	}
	arLoc, err := SaveLocaleSQLite(ctx, db, Locale{Code: "ar", Label: "Arabic", NativeLabel: "Arabic", IsRTL: true, IsActive: true, SortOrder: 3}, 1733500000000)
	if err != nil || ResolveHTMLDir(arLoc.IsRTL) != "rtl" {
		t.Fatalf("save ar RTL: %+v (%v)", arLoc, err)
	}

	rootPath, err := ComputeLocalizedFullPath("en", true, "", "/about", "about")
	if err != nil || rootPath != "/about" {
		t.Fatalf("expected root default path /about, got %q (%v)", rootPath, err)
	}
	esPath, err := ComputeLocalizedFullPath("es", false, "es", "/about", "acerca")
	if err != nil || esPath != "/es/acerca" {
		t.Fatalf("expected prefixed /es/acerca, got %q (%v)", esPath, err)
	}

	srcHash1 := ComputeSourceSHA256("About GrabLab", "<p>Hello</p>", "About", "Desc")
	locRow, err := UpsertLocalizationSQLite(ctx, db, EntryLocalization{
		EntryID:           10,
		LocaleCode:        "es",
		Slug:              "acerca",
		Title:             "Acerca de GrabLab",
		BodyHTML:          "<p>Hola</p>",
		TranslationStatus: "published",
		SourceSHA256:      srcHash1,
	}, "/about", 1733500001000)
	if err != nil || locRow.FullPath != "/es/acerca" {
		t.Fatalf("UpsertLocalizationSQLite failed: %+v (%v)", locRow, err)
	}

	// ON DELETE RESTRICT: deleting 'es' while localization exists MUST fail.
	if err := DeleteLocaleSQLite(ctx, db, "es"); !errors.Is(err, ErrLocaleInUse) {
		t.Fatalf("expected ErrLocaleInUse deleting es, got %v", err)
	}

	// Drift check when default entry changes.
	srcHash2 := ComputeSourceSHA256("About GrabLab Updated", "<p>Hello v2</p>", "About", "Desc")
	affected, err := MarkSiblingLocalizationsNeedsUpdate(ctx, db, 10, srcHash2, 1733500002000)
	if err != nil || affected != 1 {
		t.Fatalf("expected 1 localization marked needs_update, got %d (%v)", affected, err)
	}

	headHTML := BuildHeadHreflangHTML("https://example.com", "/es/acerca", []AlternateLink{
		{Hreflang: "en", Href: "/about", IsDefault: true},
		{Hreflang: "es", Href: "/es/acerca"},
	})
	for _, want := range []string{
		`<link rel="canonical" href="https://example.com/es/acerca">`,
		`<link rel="alternate" hreflang="en" href="https://example.com/about">`,
		`<link rel="alternate" hreflang="es" href="https://example.com/es/acerca">`,
		`<link rel="alternate" hreflang="x-default" href="https://example.com/about">`,
	} {
		if !strings.Contains(headHTML, want) {
			t.Fatalf("missing %q in headHTML:\n%s", want, headHTML)
		}
	}
}

func TestSitemapPaginationAndRobotsTxt(t *testing.T) {
	urls := []SitemapURL{
		{
			Loc:             "https://example.com/about",
			LastMod:         "2026-12-06T00:00:00Z",
			Status:          "published",
			RobotsDirective: "index,follow",
			Alternates: []AlternateLink{
				{Hreflang: "en", Href: "https://example.com/about", IsDefault: true},
				{Hreflang: "es", Href: "https://example.com/es/about"},
			},
		},
		{
			Loc:             "https://example.com/draft-secret",
			LastMod:         "2026-12-06T00:00:00Z",
			Status:          "draft",
			RobotsDirective: "index,follow",
		},
		{
			Loc:             "https://example.com/hidden-page",
			LastMod:         "2026-12-06T00:00:00Z",
			Status:          "published",
			RobotsDirective: "noindex,nofollow",
		},
	}

	xmlOut := BuildSitemapXML(urls)
	if !strings.Contains(xmlOut, "https://example.com/about") || !strings.Contains(xmlOut, `xhtml:link rel="alternate" hreflang="es"`) {
		t.Fatalf("unexpected sitemap XML:\n%s", xmlOut)
	}
	if strings.Contains(xmlOut, "draft-secret") || strings.Contains(xmlOut, "hidden-page") {
		t.Fatalf("draft or noindex URL leaked into sitemap XML:\n%s", xmlOut)
	}

	// Pagination > 5000 URLs
	many := make([]SitemapURL, 5005)
	for i := range many {
		many[i] = SitemapURL{
			Loc:             fmt.Sprintf("https://example.com/p/%05d", i),
			LastMod:         "2026-12-06T00:00:00Z",
			Status:          "published",
			RobotsDirective: "index,follow",
		}
	}
	idxXML := BuildSitemapIndexXML("https://example.com", len(many), DefaultSitemapPageSize, "2026-12-06T00:00:00Z")
	if !strings.Contains(idxXML, "https://example.com/sitemap-1.xml") || !strings.Contains(idxXML, "https://example.com/sitemap-2.xml") {
		t.Fatalf("expected 2 sitemap pages in index:\n%s", idxXML)
	}
	p2XML, ok := BuildSitemapPageXML(many, 2, DefaultSitemapPageSize)
	if !ok || !strings.Contains(p2XML, "https://example.com/p/05004") || strings.Contains(p2XML, "https://example.com/p/00001") {
		t.Fatalf("unexpected sitemap page 2 output (ok=%v)", ok)
	}

	robots := BuildRobotsTxt("User-agent: *\r\nDisallow: /private/\nSitemap: http://evil.example/bad.xml", "https://example.com")
	if !strings.HasSuffix(robots, "Sitemap: https://example.com/sitemap.xml\n") || strings.Contains(robots, "evil.example") {
		t.Fatalf("unexpected robots.txt:\n%s", robots)
	}
}

func TestXSSSafeJSONLDAndSERPMetrics(t *testing.T) {
	ld, err := BuildValidatedJSONLD("FAQ", VisibleEntryFields{
		Title: "FAQ</script><script>alert(1)</script>",
		FAQItems: []VisibleFAQItem{
			{Question: "Is GrabLab zero-plugin?", Answer: "Yes, 100% core modules."},
		},
	}, "")
	if err != nil {
		t.Fatalf("BuildValidatedJSONLD FAQ failed: %v", err)
	}
	if strings.Contains(ld, "</script>") || strings.Contains(ld, "<") || !strings.Contains(ld, `"FAQPage"`) {
		t.Fatalf("unsafe or malformed FAQPage JSON-LD: %s", ld)
	}

	prodLD, err := BuildValidatedJSONLD("Product", VisibleEntryFields{
		Title:           "Field Manual",
		Description:     "Hardcover guide",
		ProductSKU:      "SKU-101",
		ProductPriceStr: "24.99",
		Currency:        "USD",
		InStock:         true,
	}, "")
	if err != nil || !strings.Contains(prodLD, `"24.99"`) || !strings.Contains(prodLD, `https://schema.org/InStock`) {
		t.Fatalf("Product JSON-LD mismatch: %s (%v)", prodLD, err)
	}

	if _, err := BuildValidatedJSONLD("Product", VisibleEntryFields{Title: "Missing Price"}, ""); err == nil {
		t.Fatal("expected Product schema without visible price to fail validation")
	}

	metrics, err := EvaluateSEOPreview(SEOPreviewInput{
		SiteName:            "GrabLab",
		Title:               "Multi-Language SEO Workbench",
		Excerpt:             "Manage localized pages and sitemaps cleanly.",
		TitleTemplate:       "{{title}} | {{site_name}}",
		DescriptionTemplate: "{{excerpt}}",
		Slug:                "seo-workbench",
		LocaleCode:          "es",
		SchemaType:          "Article",
	})
	if err != nil {
		t.Fatalf("EvaluateSEOPreview failed: %v", err)
	}
	if metrics.EvaluatedTitle != "Multi-Language SEO Workbench | GrabLab" || metrics.TitleCharsStr != "38" || metrics.TitlePixels <= 0 {
		t.Fatalf("unexpected SERP metrics: %+v", metrics)
	}
}

func TestSafeUpdaterSSRFSHA256AndSnapshotRollback(t *testing.T) {
	if _, err := ValidateUpdateOrigin("http://169.254.169.254/latest/meta-data", false); err == nil {
		t.Fatal("expected GRAB-E402 rejection for metadata IP")
	}
	if _, err := ValidateUpdateOrigin("https://evil.example.com/release.zip", false); err == nil {
		t.Fatal("expected GRAB-E402 rejection for non-GitHub host")
	}
	if _, err := ValidateUpdateOrigin("https://api.github.com/repos/urbanspress/grablab-cms.stable/releases/latest", false); err != nil {
		t.Fatalf("expected api.github.com allowlisted: %v", err)
	}

	bundleBytes := []byte("grablab-v1.12.1-verified-archive-payload")
	sum := sha256.Sum256(bundleBytes)
	goodHex := hex.EncodeToString(sum[:])

	var srvURL string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/releases/latest":
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"tag_name": "v1.12.1",
				"html_url": srvURL + "/releases/tag/v1.12.1",
				"assets": []map[string]any{
					{"name": "grablab-cms-v1.12.1-bundle.zip", "browser_download_url": srvURL + "/download/bundle.zip"},
					{"name": "SHA256SUMS.txt", "browser_download_url": srvURL + "/download/SHA256SUMS.txt"},
				},
			})
		case "/download/SHA256SUMS.txt":
			_, _ = fmt.Fprintf(w, "%s  grablab-cms-v1.12.1-bundle.zip\n", goodHex)
		case "/download/bundle.zip":
			_, _ = w.Write(bundleBytes)
		case "/download/tampered.zip":
			_, _ = w.Write([]byte("tampered-payload"))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()
	srvURL = srv.URL

	ctx := context.Background()
	rel, err := FetchLatestRelease(ctx, srv.Client(), srvURL+"/releases/latest", true)
	if err != nil || rel.ReleaseTag != "v1.12.1" || rel.ExpectedSHA256 != goodHex {
		t.Fatalf("FetchLatestRelease failed: %+v (%v)", rel, err)
	}

	verifiedHex, sizeBytes, err := VerifyAndStageBundle(ctx, srv.Client(), rel.BundleURL, rel.ExpectedSHA256, true)
	if err != nil || verifiedHex != goodHex || sizeBytes != int64(len(bundleBytes)) {
		t.Fatalf("VerifyAndStageBundle failed: %s %d (%v)", verifiedHex, sizeBytes, err)
	}
	if _, _, err := VerifyAndStageBundle(ctx, srv.Client(), srvURL+"/download/tampered.zip", rel.ExpectedSHA256, true); err == nil {
		t.Fatal("expected tampered bundle SHA-256 verification to fail")
	}

	_, manifestJSON, snapSHA, err := CreatePreUpdateSnapshot(
		"snap_pre_012",
		12,
		map[string]string{"site_title": "GrabLab CMS"},
		"default-starter",
		"abcd1234",
		[]string{"migrations/012_power_i18n_seo.down.sql"},
		1733500005000,
	)
	if err != nil || len(snapSHA) != 64 || !strings.Contains(manifestJSON, "012_power_i18n_seo.down.sql") {
		t.Fatalf("CreatePreUpdateSnapshot failed: %v", err)
	}

	db := setupSEOTestDB(t)
	rec := SystemUpdateRecord{
		ID:                   "upd_1",
		ReleaseTag:           rel.ReleaseTag,
		SourceRepo:           rel.SourceRepo,
		ReleaseURL:           rel.ReleaseURL,
		BundleURL:            rel.BundleURL,
		ChecksumsURL:         rel.ChecksumsURL,
		ExpectedSHA256:       rel.ExpectedSHA256,
		VerifiedSHA256:       verifiedHex,
		SnapshotID:           "snap_pre_012",
		SnapshotSHA256:       snapSHA,
		SnapshotManifestJSON: manifestJSON,
		DownSQLPathsJSON:     `["migrations/012_power_i18n_seo.down.sql"]`,
		Status:               "applied",
		CreatedAtMs:          1733500005000,
		AppliedAtMs:          1733500006000,
		UpdatedAtMs:          1733500006000,
	}
	if err := SaveSystemUpdateSQLite(ctx, db, rec); err != nil {
		t.Fatalf("SaveSystemUpdateSQLite apply failed: %v", err)
	}
	rec.Status = "rolled_back"
	rec.RolledBackAtMs = 1733500007000
	rec.UpdatedAtMs = 1733500007000
	if err := SaveSystemUpdateSQLite(ctx, db, rec); err != nil {
		t.Fatalf("SaveSystemUpdateSQLite rollback failed: %v", err)
	}
}

func TestMigration012PostgresParityAndDownSQLReversibility(t *testing.T) {
	root := filepath.Join("..", "..", "..")
	pgUpBytes, err := os.ReadFile(filepath.Join(root, "migrations", "012_power_i18n_seo_postgres.grab"))
	if err != nil {
		t.Fatalf("read 012 postgres up: %v", err)
	}
	pgUp := string(pgUpBytes)
	idx := strings.Index(pgUp, "grablab_v112_power_i18n_seo_postgres")
	if idx < 0 {
		t.Fatal("missing version 12 block in 012_power_i18n_seo_postgres.grab")
	}
	if strings.Contains(strings.ToUpper(pgUp[idx:]), "VARCHAR") {
		t.Fatal("v12 PostgreSQL schema must contain zero VARCHAR(n) columns")
	}
	downBytes, err := os.ReadFile(filepath.Join(root, "migrations", "012_power_i18n_seo_postgres.down.sql"))
	if err != nil {
		t.Fatalf("read 012 postgres down: %v", err)
	}
	downStr := string(downBytes)
	for _, tbl := range []string{"cms_locales", "cms_entry_localizations", "cms_seo_templates", "cms_system_updates"} {
		if !strings.Contains(pgUp[idx:], tbl) {
			t.Fatalf("missing table %s in 012 postgres", tbl)
		}
		if !strings.Contains(downStr, "DROP TABLE IF EXISTS "+tbl) {
			t.Fatalf("missing DROP TABLE IF EXISTS %s in 012 postgres down.sql", tbl)
		}
	}
	if !strings.Contains(PostgresInsertLocaleSQL(), "$10") || !strings.Contains(PostgresInsertLocalizationSQL(), "$21") {
		t.Fatal("expected $1..$N parameterized PostgreSQL helpers")
	}
}
