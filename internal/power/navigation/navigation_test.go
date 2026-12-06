// What this file does: Unit and concurrency tests for Milestone 5D nested menus (depth <= 3), server-side conditional visibility pruning, DFS redirect loop detection, bounded 404 logging, and 011 migration reversibility + Postgres parity.
// What happens if deleted: `go test ./...` stops validating Milestone 5D Visual Menu, Navigation & Redirect Manager invariants.

package navigation

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/urbanspress/grablab-cms/internal/nextgen/visibility"
	_ "modernc.org/sqlite"
)

func setupNavigationTestDB(t *testing.T) *sql.DB {
	t.Helper()
	dbPath := filepath.Join(t.TempDir(), "nav_test.db")
	db, err := sql.Open("sqlite", dbPath+"?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)")
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })

	stmts := []string{
		`PRAGMA foreign_keys = ON;`,
		`CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, role TEXT NOT NULL);`,
		`CREATE TABLE entries (id INTEGER PRIMARY KEY, slug TEXT NOT NULL, full_path TEXT UNIQUE NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft');`,
		`CREATE TABLE slug_history (id INTEGER PRIMARY KEY, old_path TEXT UNIQUE NOT NULL, entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE, created_at TEXT NOT NULL);`,
		`CREATE TABLE IF NOT EXISTS cms_menus (id TEXT PRIMARY KEY, slug TEXT UNIQUE NOT NULL CHECK (length(slug) BETWEEN 2 AND 80 AND slug GLOB '[a-z0-9-]*'), name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120), location TEXT NULL CHECK (location IS NULL OR location IN ('primary','footer','mobile','sidebar')), description TEXT NOT NULL DEFAULT '', created_at_ms BIGINT NOT NULL CHECK (created_at_ms >= 0), updated_at_ms BIGINT NOT NULL CHECK (updated_at_ms >= 0));`,
		`CREATE TABLE IF NOT EXISTS cms_menu_items (id TEXT PRIMARY KEY, menu_id TEXT NOT NULL REFERENCES cms_menus(id) ON DELETE CASCADE, parent_id TEXT NULL REFERENCES cms_menu_items(id) ON DELETE CASCADE, label TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 160), link_type TEXT NOT NULL CHECK (link_type IN ('entry','custom','taxonomy','form')), entry_id BIGINT NULL REFERENCES entries(id) ON DELETE SET NULL, target_url TEXT NOT NULL DEFAULT '', open_in_new_tab BIGINT NOT NULL DEFAULT 0 CHECK (open_in_new_tab IN (0,1)), css_class TEXT NOT NULL DEFAULT '', visibility_rules_json TEXT NOT NULL DEFAULT '{}', sort_order BIGINT NOT NULL DEFAULT 0 CHECK (sort_order >= 0), created_at_ms BIGINT NOT NULL CHECK (created_at_ms >= 0), updated_at_ms BIGINT NOT NULL CHECK (updated_at_ms >= 0));`,
		`CREATE TABLE IF NOT EXISTS cms_redirects (id TEXT PRIMARY KEY, source_path TEXT UNIQUE NOT NULL CHECK (length(source_path) BETWEEN 1 AND 255), target_path TEXT NOT NULL CHECK (length(target_path) BETWEEN 1 AND 512), status_code BIGINT NOT NULL DEFAULT 301 CHECK (status_code IN (301,302)), is_active BIGINT NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)), hit_count BIGINT NOT NULL DEFAULT 0 CHECK (hit_count >= 0), notes TEXT NOT NULL DEFAULT '', created_by BIGINT NULL REFERENCES users(id) ON DELETE SET NULL, created_at_ms BIGINT NOT NULL CHECK (created_at_ms >= 0), updated_at_ms BIGINT NOT NULL CHECK (updated_at_ms >= 0), last_hit_at_ms BIGINT NOT NULL DEFAULT 0 CHECK (last_hit_at_ms >= 0));`,
		`CREATE TABLE IF NOT EXISTS cms_not_found_logs (id TEXT PRIMARY KEY, request_path TEXT UNIQUE NOT NULL CHECK (length(request_path) BETWEEN 1 AND 255), hit_count BIGINT NOT NULL DEFAULT 1 CHECK (hit_count >= 1), last_referrer TEXT NOT NULL DEFAULT '', resolved_redirect_id TEXT NULL REFERENCES cms_redirects(id) ON DELETE SET NULL, first_seen_at_ms BIGINT NOT NULL CHECK (first_seen_at_ms >= 0), last_seen_at_ms BIGINT NOT NULL CHECK (last_seen_at_ms >= 0));`,
		`INSERT INTO users (id, email, role) VALUES (1, 'admin@example.com', 'admin');`,
		`INSERT INTO entries (id, slug, full_path, title, status) VALUES (10, 'about', '/about', 'About Us', 'published');`,
		`INSERT INTO entries (id, slug, full_path, title, status) VALUES (11, 'secret-draft', '/secret-draft', 'Draft Page', 'draft');`,
	}
	for _, q := range stmts {
		if _, err := db.Exec(q); err != nil {
			t.Fatalf("exec %q: %v", q, err)
		}
	}
	return db
}

func TestMenuDepthLimitAndServerSideVisibilityPruning(t *testing.T) {
	db := setupNavigationTestDB(t)
	ctx := context.Background()

	// Depth 0 -> 1 -> 2 -> 3 (4 levels) is valid.
	validItems := []MenuItem{
		{ClientKey: "n0", Label: "Home", LinkType: "custom", TargetURL: "/", SortOrder: 0},
		{ClientKey: "n1", ParentKey: "n0", Label: "Account", LinkType: "custom", TargetURL: "/account", SortOrder: 1, VisibilityRules: &visibility.Ruleset{
			Mode:  "all",
			Rules: []visibility.Rule{{Subject: "auth.is_authenticated", Op: "eq", Value: true}},
		}},
		{ClientKey: "n2", ParentKey: "n1", Label: "Editor Desk", LinkType: "custom", TargetURL: "/admin/editorial", SortOrder: 2, VisibilityRules: &visibility.Ruleset{
			Mode:  "any",
			Rules: []visibility.Rule{{Subject: "user.role", Op: "in", Value: []any{"admin", "editor"}}},
		}},
		{ClientKey: "n3", ParentKey: "n2", Label: "VIP Tier", LinkType: "custom", TargetURL: "/vip", SortOrder: 3, VisibilityRules: &visibility.Ruleset{
			Mode:  "all",
			Rules: []visibility.Rule{{Subject: "entry.tier_min", Op: "gte", Value: int64(100)}},
		}},
	}
	loc := "primary"
	menu, saved, err := SaveMenuAndItemsSQLite(ctx, db, Menu{ID: "cmenu_1", Slug: "main-power", Name: "Main Power Nav", Location: &loc}, validItems, 1733500000000)
	if err != nil {
		t.Fatalf("SaveMenuAndItemsSQLite valid depth 3 failed: %v", err)
	}

	entryTargets := map[int64]EntryTarget{10: {ID: 10, FullPath: "/about", Status: "published"}}

	// Guest context: Account + its entire subtree (Editor Desk, VIP Tier) must be omitted from HTML!
	guestTree, err := ResolveMenuTree(saved, entryTargets, nil, visibility.Context{IsAuthenticated: false, UserRole: "guest"}, false)
	if err != nil {
		t.Fatalf("ResolveMenuTree guest: %v", err)
	}
	guestHTML := RenderSemanticNavHTML(menu, guestTree, "/")
	if strings.Contains(strings.ToLower(guestHTML), "<div") || strings.Contains(guestHTML, "style=") {
		t.Fatalf("forbidden <div> or style= in rendered nav: %s", guestHTML)
	}
	if strings.Contains(guestHTML, "/account") || strings.Contains(guestHTML, "/admin/editorial") || strings.Contains(guestHTML, "/vip") {
		t.Fatalf("guest HTML leaked hidden conditional links: %s", guestHTML)
	}
	if !strings.Contains(guestHTML, `href="/"`) || !strings.Contains(guestHTML, `aria-current="page"`) {
		t.Fatalf("expected active Home link in guest HTML: %s", guestHTML)
	}

	// Authenticated editor with entry.tier_min = 150: all 4 nested levels render!
	editorTree, err := ResolveMenuTree(saved, entryTargets, nil, visibility.Context{
		IsAuthenticated: true,
		UserRole:        "editor",
		EntryFields:     map[string]any{"tier_min": int64(150)},
	}, false)
	if err != nil {
		t.Fatalf("ResolveMenuTree editor: %v", err)
	}
	editorHTML := RenderSemanticNavHTML(menu, editorTree, "/vip")
	for _, want := range []string{"/account", "/admin/editorial", "/vip"} {
		if !strings.Contains(editorHTML, want) {
			t.Fatalf("expected %s in editor HTML: %s", want, editorHTML)
		}
	}

	// Depth 4 (5th level) MUST be rejected.
	tooDeep := append(validItems, MenuItem{ClientKey: "n4", ParentKey: "n3", Label: "Too Deep", LinkType: "custom", TargetURL: "/deep", SortOrder: 4})
	if _, _, err := SaveMenuAndItemsSQLite(ctx, db, Menu{ID: "cmenu_1", Slug: "main-power", Name: "Main Power Nav", Location: &loc}, tooDeep, 1733500001000); !errors.Is(err, ErrMenuDepth) {
		t.Fatalf("expected ErrMenuDepth for depth > 3, got %v", err)
	}

	// Cycle MUST be rejected.
	cyclic := []MenuItem{
		{ClientKey: "a", ParentKey: "b", Label: "A", LinkType: "custom", TargetURL: "/a"},
		{ClientKey: "b", ParentKey: "a", Label: "B", LinkType: "custom", TargetURL: "/b"},
	}
	if _, err := ValidateMenuItems(cyclic); !errors.Is(err, ErrMenuCycle) {
		t.Fatalf("expected ErrMenuCycle, got %v", err)
	}
}

func TestRedirectDFSCycleDetectionAndPrecedence(t *testing.T) {
	db := setupNavigationTestDB(t)
	ctx := context.Background()

	// Self-loop rejected.
	if _, err := CreateRedirectSQLite(ctx, db, RedirectRule{
		ID: "red_self", SourcePath: "/loop", TargetPath: "/loop", StatusCode: 301, IsActive: true, CreatedAtMs: 1, UpdatedAtMs: 1,
	}); !errors.Is(err, ErrRedirectSelfLoop) {
		t.Fatalf("expected ErrRedirectSelfLoop, got %v", err)
	}

	// Multi-hop chain: /a -> /b -> /c, then adding /c -> /a triggers DFS cycle detection!
	if _, err := CreateRedirectSQLite(ctx, db, RedirectRule{
		ID: "red_ab", SourcePath: "/a", TargetPath: "/b", StatusCode: 301, IsActive: true, CreatedAtMs: 1, UpdatedAtMs: 1,
	}); err != nil {
		t.Fatalf("insert /a->/b: %v", err)
	}
	if _, err := CreateRedirectSQLite(ctx, db, RedirectRule{
		ID: "red_bc", SourcePath: "/b", TargetPath: "/c", StatusCode: 302, IsActive: true, CreatedAtMs: 2, UpdatedAtMs: 2,
	}); err != nil {
		t.Fatalf("insert /b->/c: %v", err)
	}
	if _, err := CreateRedirectSQLite(ctx, db, RedirectRule{
		ID: "red_ca", SourcePath: "/c", TargetPath: "/a", StatusCode: 301, IsActive: true, CreatedAtMs: 3, UpdatedAtMs: 3,
	}); !errors.Is(err, ErrRedirectCycle) {
		t.Fatalf("expected ErrRedirectCycle on /c->/a, got %v", err)
	}

	// Reserved source prefix & published entry collision rejected.
	if _, err := CreateRedirectSQLite(ctx, db, RedirectRule{
		ID: "red_res", SourcePath: "/admin/hack", TargetPath: "/about", StatusCode: 301, IsActive: true, CreatedAtMs: 4, UpdatedAtMs: 4,
	}); !errors.Is(err, ErrReservedSourcePath) {
		t.Fatalf("expected ErrReservedSourcePath, got %v", err)
	}
	if _, err := CreateRedirectSQLite(ctx, db, RedirectRule{
		ID: "red_pub", SourcePath: "/about", TargetPath: "/other", StatusCode: 301, IsActive: true, CreatedAtMs: 5, UpdatedAtMs: 5,
	}); !errors.Is(err, ErrPublishedPathCollision) {
		t.Fatalf("expected ErrPublishedPathCollision, got %v", err)
	}

	// Unsafe javascript: target rejected.
	if _, err := ValidateRedirectTarget("javascript:alert(1)"); err == nil {
		t.Fatalf("expected javascript: redirect target rejection")
	}

	// Concurrent hit counter increments.
	var wg sync.WaitGroup
	for i := 0; i < 16; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			_ = RecordRedirectHitSQLite(ctx, db, "red_ab", int64(100+idx))
		}(i)
	}
	wg.Wait()
	var hits int64
	if err := db.QueryRow(`SELECT hit_count FROM cms_redirects WHERE id = 'red_ab'`).Scan(&hits); err != nil {
		t.Fatalf("query hits: %v", err)
	}
	if hits != 16 {
		t.Fatalf("expected 16 hits, got %d", hits)
	}
}

func TestBoundedNotFoundLogsAndOneClickResolve(t *testing.T) {
	db := setupNavigationTestDB(t)
	ctx := context.Background()

	// Strip query strings and sanitize referrer; verify bounded cap of 3 oldest-unresolved pruning.
	if _, err := LogNotFoundSQLite(ctx, db, "nf_1", "/old-promo?utm_source=x&token=secret", "https://search.example/find?q=secret", 10, 3); err != nil {
		t.Fatalf("LogNotFound 1: %v", err)
	}
	nf1, err := LogNotFoundSQLite(ctx, db, "nf_1b", "/old-promo?ref=2", "", 20, 3)
	if err != nil {
		t.Fatalf("LogNotFound upsert: %v", err)
	}
	if nf1.RequestPath != "/old-promo" || nf1.HitCount != 2 || nf1.HitCountStr != "2" || strings.Contains(nf1.LastReferrer, "secret") {
		t.Fatalf("unexpected normalized 404 log: %+v", nf1)
	}
	if _, err := LogNotFoundSQLite(ctx, db, "nf_2", "/missing-2", "", 30, 3); err != nil {
		t.Fatalf("LogNotFound 2: %v", err)
	}
	if _, err := LogNotFoundSQLite(ctx, db, "nf_3", "/missing-3", "", 40, 3); err != nil {
		t.Fatalf("LogNotFound 3: %v", err)
	}
	if _, err := LogNotFoundSQLite(ctx, db, "nf_4", "/missing-4", "", 50, 3); err != nil {
		t.Fatalf("LogNotFound 4 prune: %v", err)
	}
	var cnt int64
	if err := db.QueryRow(`SELECT COUNT(*) FROM cms_not_found_logs`).Scan(&cnt); err != nil {
		t.Fatalf("count 404 logs: %v", err)
	}
	if cnt != 3 {
		t.Fatalf("expected bounded cap of 3 rows, got %d", cnt)
	}

	// Resolve /missing-4 -> /about in 1 atomic transaction.
	redir, resolvedNF, err := ResolveNotFoundToRedirectSQLite(ctx, db, "nf_4", "red_nf4", "/about", 301, "Resolved 404", nil, 60)
	if err != nil {
		t.Fatalf("ResolveNotFoundToRedirectSQLite: %v", err)
	}
	if redir.SourcePath != "/missing-4" || redir.TargetPath != "/about" || redir.StatusCodeStr != "301" {
		t.Fatalf("unexpected resolved redirect: %+v", redir)
	}
	if resolvedNF.ResolvedRedirectID == nil || *resolvedNF.ResolvedRedirectID != "red_nf4" {
		t.Fatalf("expected resolved_redirect_id = red_nf4, got %+v", resolvedNF)
	}
}

func TestMigration011PostgresParityAndReversibility(t *testing.T) {
	root := filepath.Join("..", "..", "..")
	pgUp, err := os.ReadFile(filepath.Join(root, "migrations", "011_power_navigation_postgres.grab"))
	if err != nil {
		t.Fatalf("read 011_power_navigation_postgres.grab: %v", err)
	}
	pgDown, err := os.ReadFile(filepath.Join(root, "migrations", "011_power_navigation_postgres.down.sql"))
	if err != nil {
		t.Fatalf("read 011_power_navigation_postgres.down.sql: %v", err)
	}
	sqDown, err := os.ReadFile(filepath.Join(root, "migrations", "011_power_navigation.down.sql"))
	if err != nil {
		t.Fatalf("read 011_power_navigation.down.sql: %v", err)
	}

	pgStr := string(pgUp)
	idx := strings.Index(pgStr, "grablab_v111_power_navigation_postgres")
	if idx < 0 {
		t.Fatalf("missing v11 postgres migration step")
	}
	v11Part := pgStr[idx:]
	if strings.Contains(strings.ToUpper(v11Part), "VARCHAR") {
		t.Fatalf("v11 postgres migration must contain zero VARCHAR(n) columns")
	}
	for _, tbl := range []string{"cms_menus", "cms_menu_items", "cms_redirects", "cms_not_found_logs"} {
		if !strings.Contains(v11Part, tbl) {
			t.Fatalf("missing table %s in v11 postgres migration", tbl)
		}
		if !strings.Contains(string(pgDown), "DROP TABLE IF EXISTS "+tbl) {
			t.Fatalf("missing DROP TABLE IF EXISTS %s in postgres .down.sql", tbl)
		}
		if !strings.Contains(string(sqDown), "DROP TABLE IF EXISTS "+tbl) {
			t.Fatalf("missing DROP TABLE IF EXISTS %s in sqlite .down.sql", tbl)
		}
	}

	// Execute SQLite rollback against live test DB.
	db := setupNavigationTestDB(t)
	if _, err := db.Exec(string(sqDown)); err != nil {
		t.Fatalf("exec sqlite 011 .down.sql: %v", err)
	}
	var rem int64
	if err := db.QueryRow(`SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name IN ('cms_menus','cms_menu_items','cms_redirects','cms_not_found_logs')`).Scan(&rem); err != nil {
		t.Fatalf("check tables after rollback: %v", err)
	}
	if rem != 0 {
		t.Fatalf("expected all 4 v11 tables dropped after .down.sql, got %d remaining", rem)
	}

	// Verify PostgreSQL $1..$N helpers start cleanly at $1.
	for _, q := range []string{
		PostgresInsertMenuSQL(),
		PostgresInsertMenuItemSQL(),
		PostgresInsertRedirectSQL(),
		PostgresRecordRedirectHitSQL(),
		PostgresUpsertNotFoundLogSQL(),
		PostgresPruneNotFoundLogsSQL(),
		PostgresResolveNotFoundLogSQL(),
	} {
		if !strings.Contains(q, "$1") {
			t.Fatalf("expected PostgreSQL $1 parameter in %q", q)
		}
	}
}
