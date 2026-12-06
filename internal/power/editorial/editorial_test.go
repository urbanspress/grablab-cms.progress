// What this file does: Unit and concurrency tests verifying Milestone 5B 009 migrations + .down.sql reversibility, PostgreSQL 18 TEXT/BIGINT parity, role-gated transitions, LCS revision diffs + restore, and multi-worker fenced scheduler leasing.
// What happens if deleted: `go test ./...` stops validating Milestone 5B Power Editorial invariants.

package editorial

import (
	"context"
	"database/sql"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	_ "modernc.org/sqlite"
)

func setupEditorialTestDB(t *testing.T) *sql.DB {
	t.Helper()
	dbPath := filepath.Join(t.TempDir(), "editorial_test.db")
	db, err := sql.Open("sqlite", dbPath+"?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)")
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })

	stmts := []string{
		`PRAGMA foreign_keys = ON;`,
		`CREATE TABLE content_types (id INTEGER PRIMARY KEY, slug TEXT UNIQUE NOT NULL);`,
		`CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, role TEXT NOT NULL);`,
		`CREATE TABLE entries (id INTEGER PRIMARY KEY, content_type_id INTEGER NOT NULL REFERENCES content_types(id), slug TEXT NOT NULL, full_path TEXT UNIQUE NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft', body_html TEXT NOT NULL DEFAULT '', custom_fields_json TEXT NOT NULL DEFAULT '{}', meta_title TEXT NOT NULL DEFAULT '', meta_description TEXT NOT NULL DEFAULT '', author_id INTEGER NULL REFERENCES users(id) ON DELETE SET NULL, published_at TEXT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);`,
		`CREATE TABLE IF NOT EXISTS cms_editorial_reviews (id TEXT PRIMARY KEY, entry_id BIGINT NOT NULL REFERENCES entries(id) ON DELETE CASCADE, reviewer_user_id BIGINT NULL REFERENCES users(id) ON DELETE SET NULL, author_user_id BIGINT NULL REFERENCES users(id) ON DELETE SET NULL, from_status TEXT NOT NULL, to_status TEXT NOT NULL, decision TEXT NOT NULL CHECK (decision IN ('submitted','comment','changes_requested','approved','rejected','scheduled','published','unpublished','restored')), field_anchor TEXT NOT NULL DEFAULT 'general', comment_text TEXT NOT NULL, is_resolved BIGINT NOT NULL DEFAULT 0 CHECK (is_resolved IN (0,1)), created_at_ms BIGINT NOT NULL CHECK (created_at_ms >= 0), updated_at_ms BIGINT NOT NULL CHECK (updated_at_ms >= 0));`,
		`CREATE TABLE IF NOT EXISTS cms_entry_schedules (id TEXT PRIMARY KEY, entry_id BIGINT NOT NULL REFERENCES entries(id) ON DELETE CASCADE, action TEXT NOT NULL CHECK (action IN ('publish','unpublish')), scheduled_for_ms BIGINT NOT NULL CHECK (scheduled_for_ms >= 0), status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','leased','completed','cancelled','failed')), lease_owner TEXT NOT NULL DEFAULT '', lease_expires_at_ms BIGINT NOT NULL DEFAULT 0 CHECK (lease_expires_at_ms >= 0), fence_token BIGINT NOT NULL DEFAULT 1 CHECK (fence_token >= 1), last_error TEXT NOT NULL DEFAULT '', created_by BIGINT NULL REFERENCES users(id) ON DELETE SET NULL, created_at_ms BIGINT NOT NULL CHECK (created_at_ms >= 0), updated_at_ms BIGINT NOT NULL CHECK (updated_at_ms >= 0));`,
		`CREATE TABLE IF NOT EXISTS cms_entry_revisions (id TEXT PRIMARY KEY, entry_id BIGINT NOT NULL REFERENCES entries(id) ON DELETE CASCADE, revision_num BIGINT NOT NULL CHECK (revision_num >= 1), title TEXT NOT NULL, slug TEXT NOT NULL, status TEXT NOT NULL, body_html TEXT NOT NULL DEFAULT '', custom_fields_json TEXT NOT NULL DEFAULT '{}', meta_title TEXT NOT NULL DEFAULT '', meta_description TEXT NOT NULL DEFAULT '', content_sha256 TEXT NOT NULL CHECK (length(content_sha256) = 64), change_summary TEXT NOT NULL DEFAULT '', created_by BIGINT NULL REFERENCES users(id) ON DELETE SET NULL, created_at_ms BIGINT NOT NULL CHECK (created_at_ms >= 0), UNIQUE(entry_id, revision_num));`,
		`CREATE INDEX IF NOT EXISTS idx_cms_editorial_reviews_entry ON cms_editorial_reviews(entry_id, created_at_ms);`,
		`CREATE INDEX IF NOT EXISTS idx_cms_entry_schedules_due ON cms_entry_schedules(status, scheduled_for_ms);`,
		`CREATE INDEX IF NOT EXISTS idx_cms_entry_revisions_entry ON cms_entry_revisions(entry_id, revision_num);`,
		`INSERT INTO content_types (id, slug) VALUES (1, 'post');`,
		`INSERT INTO users (id, email, role) VALUES (1, 'admin@example.com', 'admin'), (2, 'editor@example.com', 'editor'), (3, 'author@example.com', 'author');`,
		`INSERT INTO entries (id, content_type_id, slug, full_path, title, status, body_html, author_id, created_at, updated_at) VALUES (1, 1, 'editorial-post', '/blog/editorial-post', 'First Draft', 'draft', '<p>Line 1</p>', 3, '2026-12-06T00:00:00Z', '2026-12-06T00:00:00Z');`,
	}
	for _, q := range stmts {
		if _, err := db.Exec(q); err != nil {
			t.Fatalf("exec %q: %v", q, err)
		}
	}
	return db
}

func TestRoleGatedWorkflowStateMachine(t *testing.T) {
	// Author can submit own draft -> in_review
	dec, err := EvaluateTransition("author", true, StatusDraft, "submit")
	if err != nil || dec.ToStatus != StatusInReview || dec.Decision != DecisionSubmitted {
		t.Fatalf("expected author submit to succeed, got (%+v, %v)", dec, err)
	}
	// Author blocked from approving, scheduling, publishing, or touching another user's entry
	for _, act := range []string{"approve", "schedule", "publish", "request_changes", "unpublish"} {
		if _, err := EvaluateTransition("author", true, StatusInReview, act); err == nil {
			t.Fatalf("expected author to be blocked from %q", act)
		}
	}
	if _, err := EvaluateTransition("author", false, StatusDraft, "submit"); err == nil {
		t.Fatalf("expected author to be blocked from another user's entry")
	}
	if _, err := EvaluateTransition("viewer", true, StatusDraft, "submit"); err == nil {
		t.Fatalf("expected viewer to be blocked")
	}

	// Editor full chain: in_review -> approved -> scheduled -> published -> draft (unpublish)
	if dec, err := EvaluateTransition("editor", false, StatusInReview, "approve"); err != nil || dec.ToStatus != StatusApproved {
		t.Fatalf("editor approve failed: %v", err)
	}
	if dec, err := EvaluateTransition("editor", false, StatusApproved, "schedule"); err != nil || dec.ToStatus != StatusScheduled {
		t.Fatalf("editor schedule failed: %v", err)
	}
	if dec, err := EvaluateTransition("editor", false, StatusScheduled, "publish"); err != nil || dec.ToStatus != StatusPublished {
		t.Fatalf("editor publish failed: %v", err)
	}
	if dec, err := EvaluateTransition("admin", false, StatusPublished, "unpublish"); err != nil || dec.ToStatus != StatusDraft {
		t.Fatalf("admin unpublish failed: %v", err)
	}
}

func TestRevisionDiffAndNonDestructiveRestore(t *testing.T) {
	ctx := context.Background()
	db := setupEditorialTestDB(t)
	uid := int64(3)
	eid := int64(2)

	r1, err := InsertRevisionSQLite(ctx, db, RevisionRecord{
		ID:            "rev_1",
		EntryID:       1,
		RevisionNum:   1,
		Title:         "First Draft",
		Slug:          "editorial-post",
		Status:        StatusDraft,
		BodyHTML:      "<p>Intro paragraph</p>\n<p>Original second line</p>",
		MetaTitle:     "Old Meta",
		ChangeSummary: "Initial draft",
		CreatedBy:     &uid,
		CreatedAtMs:   1700000001000,
	})
	if err != nil {
		t.Fatalf("insert rev 1: %v", err)
	}
	r2, err := InsertRevisionSQLite(ctx, db, RevisionRecord{
		ID:            "rev_2",
		EntryID:       1,
		RevisionNum:   2,
		Title:         "Revised Headline",
		Slug:          "editorial-post",
		Status:        StatusInReview,
		BodyHTML:      "<p>Intro paragraph</p>\n<p>Updated second line</p>\n<p>Closing CTA</p>",
		MetaTitle:     "New Meta",
		ChangeSummary: "Submitted for review",
		CreatedBy:     &uid,
		CreatedAtMs:   1700000002000,
	})
	if err != nil {
		t.Fatalf("insert rev 2: %v", err)
	}

	report := CompareRevisions(r1, r2)
	if report.AddedLines == 0 || report.DeletedLines == 0 || report.UnchangedLines == 0 {
		t.Fatalf("expected added, deleted, and unchanged lines in diff report, got %+v", report)
	}
	if report.AddedLinesStr == "" || report.DeletedLinesStr == "" {
		t.Fatalf("expected ADR-025c base-10 wire strings")
	}

	restored, err := RestoreRevisionSQLite(ctx, db, 1, "rev_1", &eid, "rev_3", "erev_restore_1", 1700000003000, "2026-12-06T00:05:00Z")
	if err != nil {
		t.Fatalf("restore rev_1: %v", err)
	}
	if restored.RevisionNum != 3 || restored.Title != "First Draft" {
		t.Fatalf("expected non-destructive revision #3 restoring First Draft, got %+v", restored)
	}

	var totalRevs int64
	if err := db.QueryRow(`SELECT COUNT(*) FROM cms_entry_revisions WHERE entry_id = 1`).Scan(&totalRevs); err != nil || totalRevs != 3 {
		t.Fatalf("expected 3 preserved revisions, got %d (%v)", totalRevs, err)
	}
}

func TestMultiWorkerFencedSchedulerRace(t *testing.T) {
	ctx := context.Background()
	db := setupEditorialTestDB(t)
	if _, err := db.Exec(`UPDATE entries SET status = 'scheduled' WHERE id = 1`); err != nil {
		t.Fatalf("set scheduled: %v", err)
	}
	if err := InsertScheduleSQLite(ctx, db, ScheduleRecord{
		ID:             "sched_1",
		EntryID:        1,
		Action:         "publish",
		ScheduledForMs: 1700000000000,
	}, 1699999990000); err != nil {
		t.Fatalf("insert schedule: %v", err)
	}

	const workers = 8
	var wg sync.WaitGroup
	results := make([]TickSummary, workers)
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			res, _ := TickDueSchedulesSQLite(ctx, db, "worker-"+string(rune('a'+idx)), 1700000005000, "2026-12-06T00:10:00Z")
			results[idx] = res
		}(i)
	}
	wg.Wait()

	var totalCompleted int64
	for _, r := range results {
		totalCompleted += r.CompletedCount
	}
	if totalCompleted != 1 {
		t.Fatalf("expected exactly 1 worker to complete fenced schedule, got %d (%+v)", totalCompleted, results)
	}

	var entryStatus string
	var schedStatus string
	var fence int64
	_ = db.QueryRow(`SELECT status FROM entries WHERE id = 1`).Scan(&entryStatus)
	_ = db.QueryRow(`SELECT status, fence_token FROM cms_entry_schedules WHERE id = 'sched_1'`).Scan(&schedStatus, &fence)
	if entryStatus != StatusPublished || schedStatus != "completed" || fence != 2 {
		t.Fatalf("unexpected post-tick state: entry=%q sched=%q fence=%d", entryStatus, schedStatus, fence)
	}
}

func TestMigration009ReversibilityAndPostgresParity(t *testing.T) {
	ctx := context.Background()
	db := setupEditorialTestDB(t)
	downSQL, err := os.ReadFile(filepath.Join("..", "..", "..", "migrations", "009_power_editorial.down.sql"))
	if err != nil {
		t.Fatalf("read 009 down.sql: %v", err)
	}
	if _, err := db.ExecContext(ctx, string(downSQL)); err != nil {
		t.Fatalf("execute 009 down.sql: %v", err)
	}
	var cnt int
	if err := db.QueryRow(`SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name IN ('cms_editorial_reviews','cms_entry_schedules','cms_entry_revisions')`).Scan(&cnt); err != nil || cnt != 0 {
		t.Fatalf("expected 0 v9 tables after rollback, got %d (%v)", cnt, err)
	}

	pgUp, err := os.ReadFile(filepath.Join("..", "..", "..", "migrations", "009_power_editorial_postgres.grab"))
	if err != nil {
		t.Fatalf("read pg 009: %v", err)
	}
	pgStr := string(pgUp)
	idx := strings.Index(pgStr, "grablab_v19_power_editorial_postgres")
	if idx < 0 {
		t.Fatalf("missing v9 block in postgres migration")
	}
	if strings.Contains(strings.ToUpper(pgStr[idx:]), "VARCHAR") {
		t.Fatalf("v9 PostgreSQL schema must use TEXT + BIGINT with zero VARCHAR(n)")
	}
	if !strings.Contains(PostgresInsertReviewSQL(), "$12") || !strings.Contains(PostgresAcquireLeaseSQL(), "$6") {
		t.Fatalf("expected $1..$N parameterized PostgreSQL SQL")
	}
}
