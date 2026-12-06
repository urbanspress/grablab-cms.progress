// What this file does: Unit and integration tests verifying Milestone 5A 008 migrations + .down.sql reversibility, PostgreSQL 18 TEXT/BIGINT parity, semantic <form>/<fieldset> rendering, int64 fields, spam checks, formula-safe CSV, GRAB-E402 SSRF, HMAC-SHA256 signing, and 3x exponential backoff retries.
// What happens if deleted: `go test ./...` stops validating Milestone 5A Power Forms invariants.

package forms

import (
	"context"
	"database/sql"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	_ "modernc.org/sqlite"
)

func TestValidateAndRenderSemanticForm(t *testing.T) {
	form := FormDefinition{
		ID:                "frm_01",
		Slug:              "contact-sales",
		Title:             "Contact Sales & Inquiries",
		Description:       "Reach our publishing desk.",
		Status:            "published",
		SubmitLabel:       "Send Inquiry",
		HoneypotFieldName: "company_website",
		RateLimitPerMin:   15,
		MinSubmitMs:       1200,
	}
	if err := ValidateFormDefinition(&form); err != nil {
		t.Fatalf("unexpected form validation error: %v", err)
	}
	fields, err := ValidateFieldList([]FormField{
		{ID: "ff_1", FieldKey: "full_name", FieldType: "text", Label: "Full Name", IsRequired: true, WidthCols: 6},
		{ID: "ff_2", FieldKey: "email", FieldType: "email", Label: "Work Email", IsRequired: true, WidthCols: 6},
		{ID: "ff_3", FieldKey: "seat_count", FieldType: "int64", Label: "Seat Count", IsRequired: true, WidthCols: 6},
		{ID: "ff_4", FieldKey: "plan", FieldType: "select", Label: "Plan", IsRequired: true, Options: []string{"Starter", "Studio"}, WidthCols: 6},
		{ID: "ff_5", FieldKey: "terms", FieldType: "checkbox", Label: "Accept terms", IsRequired: true, WidthCols: 12},
	})
	if err != nil {
		t.Fatalf("unexpected field validation error: %v", err)
	}

	rendered := RenderSemanticFormHTML(form, fields, 1700000000000, "sig_abc")
	lower := strings.ToLower(rendered)
	if strings.Contains(lower, "<div") {
		t.Fatalf("rendered form must contain zero <div> elements: %s", rendered)
	}
	if strings.Contains(lower, "style=") {
		t.Fatalf("rendered form must contain zero inline style attributes: %s", rendered)
	}
	if !strings.Contains(rendered, `<form class="cms-public-form"`) || !strings.Contains(rendered, `<fieldset class="cms-form-fieldset">`) {
		t.Fatalf("rendered form missing semantic <form>/<fieldset>: %s", rendered)
	}
	if !strings.Contains(rendered, `name="company_website"`) || !strings.Contains(rendered, `inputmode="numeric"`) {
		t.Fatalf("rendered form missing honeypot or int64 numeric input: %s", rendered)
	}

	// Valid submission with exact int64 parsing
	norm, err := ValidateSubmissionValues(fields, map[string]any{
		"full_name":  " Ada Lovelace ",
		"email":      "ada@example.com",
		"seat_count": "42",
		"plan":       "Studio",
		"terms":      true,
	})
	if err != nil {
		t.Fatalf("expected valid submission, got %v", err)
	}
	if norm["seat_count"] != "42" || norm["terms"] != "true" {
		t.Fatalf("unexpected normalized values: %#v", norm)
	}

	// Reject non-int64 float string
	if _, err := ValidateSubmissionValues(fields, map[string]any{
		"full_name":  "Ada",
		"email":      "ada@example.com",
		"seat_count": "12.5",
		"plan":       "Studio",
		"terms":      true,
	}); err == nil {
		t.Fatalf("expected error for non-int64 float string")
	}
}

func TestSpamAndFormulaSafeCSV(t *testing.T) {
	if spam, reason := EvaluateSpam("http://spam.invalid", 1000, 5000, 1200); !spam || reason != "honeypot_triggered" {
		t.Fatalf("expected honeypot spam trigger, got (%v, %q)", spam, reason)
	}
	if spam, reason := EvaluateSpam("", 5000, 5500, 1200); !spam || reason != "dwell_time_too_fast" {
		t.Fatalf("expected dwell_time_too_fast trigger, got (%v, %q)", spam, reason)
	}
	if spam, _ := EvaluateSpam("", 5000, 7000, 1200); spam {
		t.Fatalf("expected clean submission above minSubmitMs")
	}

	csvBytes, err := ExportSubmissionsCSV(
		[]FormField{{FieldKey: "note"}},
		[]SubmissionRecord{{
			ID:             "sub_1",
			Status:         "unread",
			WebhookStatus:  "delivered",
			PayloadSHA256:  strings.Repeat("a", 64),
			CreatedAtMs:    1700000000000,
			Payload:        map[string]string{"note": "=CMD('calc')"},
		}},
	)
	if err != nil {
		t.Fatalf("unexpected csv export error: %v", err)
	}
	if !strings.Contains(string(csvBytes), "'=CMD('calc')") {
		t.Fatalf("expected formula-injection neutralization prefix, got: %s", string(csvBytes))
	}
}

func TestWebhookSSRFHMACAndExponentialRetry(t *testing.T) {
	for _, bad := range []string{
		"http://example.com/hook",
		"https://169.254.169.254/latest/meta-data",
		"https://10.0.0.5/internal",
		"https://user:pass@example.com/hook",
	} {
		if _, err := ValidateWebhookURL(bad, false); err == nil {
			t.Fatalf("expected GRAB-E402 rejection for %q", bad)
		}
	}

	var calls atomic.Int32
	var seenSig string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := calls.Add(1)
		if n <= 2 {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		seenSig = r.Header.Get("X-GrabLab-Signature")
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	var sleeps []time.Duration
	body := []byte(`{"form":"contact","seat_count":"10"}`)
	res := DeliverWithRetry(
		context.Background(),
		srv.Client(),
		srv.URL,
		"super_webhook_secret",
		"sub_99",
		1700000001234,
		body,
		true,
		func(d time.Duration) { sleeps = append(sleeps, d) },
	)
	if res.Status != "delivered" || res.Attempts != 3 || res.HTTPCode != 200 {
		t.Fatalf("expected delivered after 3 attempts (2 retries), got %+v", res)
	}
	if len(sleeps) != 2 || sleeps[0] != 100*time.Millisecond || sleeps[1] != 200*time.Millisecond {
		t.Fatalf("expected exponential backoff delays [100ms, 200ms], got %v", sleeps)
	}
	if !VerifyWebhookHMAC("super_webhook_secret", 1700000001234, body, seenSig) {
		t.Fatalf("HMAC-SHA256 verification failed for %q", seenSig)
	}
}

func TestSQLite008MigrationAndDownReversibility(t *testing.T) {
	root := filepath.Join("..", "..", "..")
	pgUp, err := os.ReadFile(filepath.Join(root, "migrations", "008_power_forms_postgres.grab"))
	if err != nil {
		t.Fatalf("read 008 postgres migration: %v", err)
	}
	pgDown, err := os.ReadFile(filepath.Join(root, "migrations", "008_power_forms_postgres.down.sql"))
	if err != nil {
		t.Fatalf("read 008 postgres down.sql: %v", err)
	}
	v8Idx := strings.Index(string(pgUp), "grablab_v18_power_forms_postgres")
	if v8Idx < 0 {
		t.Fatalf("missing version 8 block in 008_power_forms_postgres.grab")
	}
	if strings.Contains(strings.ToUpper(string(pgUp)[v8Idx:]), "VARCHAR") {
		t.Fatalf("008 postgres v8 block must use TEXT, never VARCHAR")
	}
	for _, tbl := range []string{"cms_forms", "cms_form_fields", "cms_form_submissions"} {
		if !strings.Contains(string(pgDown), "DROP TABLE IF EXISTS "+tbl) {
			t.Fatalf("missing DROP TABLE IF EXISTS %s in 008_power_forms_postgres.down.sql", tbl)
		}
	}
	if !strings.Contains(PostgresInsertFormSQL(), "$17") {
		t.Fatalf("PostgresInsertFormSQL must use $1..$17 placeholders")
	}

	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatalf("open sqlite memory: %v", err)
	}
	defer db.Close()

	ddl := `
	CREATE TABLE cms_forms (id TEXT PRIMARY KEY, slug TEXT UNIQUE NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'draft', submit_label TEXT NOT NULL DEFAULT 'Submit', success_message TEXT NOT NULL DEFAULT 'Thanks', redirect_url TEXT NOT NULL DEFAULT '', honeypot_field_name TEXT NOT NULL DEFAULT 'company_website', rate_limit_per_min BIGINT NOT NULL DEFAULT 10, min_submit_ms BIGINT NOT NULL DEFAULT 1200, webhook_url TEXT NOT NULL DEFAULT '', webhook_secret_enc TEXT NOT NULL DEFAULT '', webhook_enabled BIGINT NOT NULL DEFAULT 0, created_by TEXT NOT NULL DEFAULT 'system', created_at_ms BIGINT NOT NULL, updated_at_ms BIGINT NOT NULL);
	CREATE TABLE cms_form_fields (id TEXT PRIMARY KEY, form_id TEXT NOT NULL REFERENCES cms_forms(id) ON DELETE CASCADE, field_key TEXT NOT NULL, field_type TEXT NOT NULL, label TEXT NOT NULL, placeholder TEXT NOT NULL DEFAULT '', help_text TEXT NOT NULL DEFAULT '', is_required BIGINT NOT NULL DEFAULT 0, options_json TEXT NOT NULL DEFAULT '[]', validation_json TEXT NOT NULL DEFAULT '{}', sort_order BIGINT NOT NULL DEFAULT 0, width_cols BIGINT NOT NULL DEFAULT 12, created_at_ms BIGINT NOT NULL, updated_at_ms BIGINT NOT NULL, UNIQUE(form_id, field_key));
	CREATE TABLE cms_form_submissions (id TEXT PRIMARY KEY, form_id TEXT NOT NULL REFERENCES cms_forms(id) ON DELETE CASCADE, status TEXT NOT NULL DEFAULT 'unread', payload_json TEXT NOT NULL, submitter_ip_hash TEXT NOT NULL DEFAULT '', user_agent TEXT NOT NULL DEFAULT '', webhook_status TEXT NOT NULL DEFAULT 'none', webhook_http_code BIGINT NOT NULL DEFAULT 0, webhook_attempts BIGINT NOT NULL DEFAULT 0, webhook_last_error TEXT NOT NULL DEFAULT '', payload_sha256 TEXT NOT NULL, created_at_ms BIGINT NOT NULL, updated_at_ms BIGINT NOT NULL);
	CREATE INDEX idx_cms_forms_status ON cms_forms(status, updated_at_ms);
	CREATE INDEX idx_cms_form_fields_sort ON cms_form_fields(form_id, sort_order);
	CREATE INDEX idx_cms_form_submissions_form ON cms_form_submissions(form_id, status, created_at_ms);
	`
	if _, err := db.Exec(ddl); err != nil {
		t.Fatalf("apply sqlite schema: %v", err)
	}
	err = InsertFormSQLite(context.Background(), db, FormDefinition{
		ID: "frm_t1", Slug: "newsletter", Title: "Newsletter", Status: "published", CreatedAtMs: 1, UpdatedAtMs: 1,
	})
	if err != nil {
		t.Fatalf("insert sqlite form: %v", err)
	}

	sqDown, err := os.ReadFile(filepath.Join(root, "migrations", "008_power_forms.down.sql"))
	if err != nil {
		t.Fatalf("read 008 sqlite down.sql: %v", err)
	}
	if _, err := db.Exec(string(sqDown)); err != nil {
		t.Fatalf("execute 008 sqlite down.sql: %v", err)
	}
	var cnt int
	if err := db.QueryRow(`SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name LIKE 'cms_form%'`).Scan(&cnt); err != nil || cnt != 0 {
		t.Fatalf("expected 0 cms_form* tables after rollback, got %d (err=%v)", cnt, err)
	}
}
