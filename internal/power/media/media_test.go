// What this file does: Unit and concurrency tests for Milestone 5C offline WebP encoding/variants, int64 focal-point math, WCAG alt-text gate, AWS SigV4 + GRAB-E402, atomic download token concurrency, and 010 migration reversibility + Postgres parity.
// What happens if deleted: `go test ./...` stops validating Milestone 5C Smart Media & Digital Asset Vault invariants.

package media

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"image"
	"image/color"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"golang.org/x/image/webp"
	_ "modernc.org/sqlite"
)

func setupMediaTestDB(t *testing.T) *sql.DB {
	t.Helper()
	dbPath := filepath.Join(t.TempDir(), "media_test.db")
	db, err := sql.Open("sqlite", dbPath+"?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)")
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })

	stmts := []string{
		`PRAGMA foreign_keys = ON;`,
		`CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, role TEXT NOT NULL);`,
		`CREATE TABLE media (id INTEGER PRIMARY KEY, filename TEXT UNIQUE NOT NULL, original_name TEXT NOT NULL, storage_path TEXT UNIQUE NOT NULL, mime_type TEXT NOT NULL, byte_size INTEGER NOT NULL, width INTEGER NULL, height INTEGER NULL, alt_text TEXT NOT NULL DEFAULT '', is_decorative INTEGER NOT NULL DEFAULT 0, caption TEXT NOT NULL DEFAULT '', sha256_hex TEXT NOT NULL, uploader_id INTEGER NULL REFERENCES users(id) ON DELETE SET NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);`,
		`CREATE TABLE IF NOT EXISTS cms_media_folders (id TEXT PRIMARY KEY, parent_id TEXT NULL REFERENCES cms_media_folders(id) ON DELETE SET NULL, slug TEXT NOT NULL CHECK (length(slug) BETWEEN 2 AND 80 AND slug GLOB '[a-z0-9-]*'), name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120), sort_order BIGINT NOT NULL DEFAULT 0 CHECK (sort_order >= 0), created_by BIGINT NULL REFERENCES users(id) ON DELETE SET NULL, created_at_ms BIGINT NOT NULL CHECK (created_at_ms >= 0), updated_at_ms BIGINT NOT NULL CHECK (updated_at_ms >= 0), UNIQUE(parent_id, slug));`,
		`CREATE TABLE IF NOT EXISTS cms_media_asset_meta (media_id BIGINT PRIMARY KEY REFERENCES media(id) ON DELETE CASCADE, folder_id TEXT NULL REFERENCES cms_media_folders(id) ON DELETE SET NULL, focal_x_bps BIGINT NOT NULL DEFAULT 5000 CHECK (focal_x_bps BETWEEN 0 AND 10000), focal_y_bps BIGINT NOT NULL DEFAULT 5000 CHECK (focal_y_bps BETWEEN 0 AND 10000), storage_backend TEXT NOT NULL DEFAULT 'local' CHECK (storage_backend IN ('local','s3','b2')), remote_object_key TEXT NOT NULL DEFAULT '', updated_at_ms BIGINT NOT NULL CHECK (updated_at_ms >= 0));`,
		`CREATE TABLE IF NOT EXISTS cms_media_variants (id TEXT PRIMARY KEY, media_id BIGINT NOT NULL REFERENCES media(id) ON DELETE CASCADE, variant_key TEXT NOT NULL CHECK (variant_key IN ('thumb_320','card_640','content_1024','hero_1600')), format TEXT NOT NULL DEFAULT 'webp' CHECK (format IN ('webp')), width BIGINT NOT NULL CHECK (width > 0), height BIGINT NOT NULL CHECK (height > 0), byte_size BIGINT NOT NULL CHECK (byte_size > 0), storage_path TEXT UNIQUE NOT NULL, focal_x_bps BIGINT NOT NULL CHECK (focal_x_bps BETWEEN 0 AND 10000), focal_y_bps BIGINT NOT NULL CHECK (focal_y_bps BETWEEN 0 AND 10000), sha256_hex TEXT NOT NULL CHECK (length(sha256_hex) = 64), created_at_ms BIGINT NOT NULL CHECK (created_at_ms >= 0), UNIQUE(media_id, variant_key, format));`,
		`CREATE TABLE IF NOT EXISTS cms_download_tokens (id TEXT PRIMARY KEY, media_id BIGINT NOT NULL REFERENCES media(id) ON DELETE CASCADE, token_hash TEXT UNIQUE NOT NULL CHECK (length(token_hash) = 64), label TEXT NOT NULL DEFAULT '', storage_backend TEXT NOT NULL DEFAULT 'local' CHECK (storage_backend IN ('local','s3','b2')), max_downloads BIGINT NOT NULL DEFAULT 10 CHECK (max_downloads BETWEEN 1 AND 100000), remaining_downloads BIGINT NOT NULL CHECK (remaining_downloads >= 0), expires_at_ms BIGINT NOT NULL CHECK (expires_at_ms >= 0), is_revoked BIGINT NOT NULL DEFAULT 0 CHECK (is_revoked IN (0,1)), created_by BIGINT NULL REFERENCES users(id) ON DELETE SET NULL, created_at_ms BIGINT NOT NULL CHECK (created_at_ms >= 0), last_used_at_ms BIGINT NOT NULL DEFAULT 0 CHECK (last_used_at_ms >= 0));`,
		`CREATE INDEX IF NOT EXISTS idx_cms_media_folders_parent ON cms_media_folders(parent_id, sort_order);`,
		`CREATE INDEX IF NOT EXISTS idx_cms_media_asset_meta_folder ON cms_media_asset_meta(folder_id);`,
		`CREATE INDEX IF NOT EXISTS idx_cms_media_variants_media ON cms_media_variants(media_id, variant_key);`,
		`CREATE INDEX IF NOT EXISTS idx_cms_download_tokens_media ON cms_download_tokens(media_id, expires_at_ms);`,
		`INSERT INTO users (id, email, role) VALUES (1, 'admin@example.com', 'admin');`,
		`INSERT INTO media (id, filename, original_name, storage_path, mime_type, byte_size, width, height, alt_text, is_decorative, caption, sha256_hex, uploader_id, created_at, updated_at) VALUES (1, 'hero.png', 'hero.png', 'hero.png.b64', 'image/png', 1024, 1800, 900, 'Book launch banner', 0, '', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 1, '2026-12-06T00:00:00Z', '2026-12-06T00:00:00Z');`,
	}
	for _, q := range stmts {
		if _, err := db.Exec(q); err != nil {
			t.Fatalf("exec %q: %v", q, err)
		}
	}
	return db
}

func makeSamplePNG(w, h int) []byte {
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			a := uint8(255)
			if x < w/4 && y < h/4 {
				a = 200
			}
			img.SetNRGBA(x, y, color.NRGBA{
				R: uint8((x * 255) / maxInt(1, w-1)),
				G: uint8((y * 255) / maxInt(1, h-1)),
				B: uint8(((x + y) * 127) / maxInt(1, w+h-2)),
				A: a,
			})
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		panic(err)
	}
	return buf.Bytes()
}

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}

func TestWebPRoundTripAndResponsiveVariants(t *testing.T) {
	rawPNG := makeSamplePNG(800, 400)
	variants, srcW, srcH, err := GenerateWebPVariants(rawPNG, 2500, 7500)
	if err != nil {
		t.Fatalf("GenerateWebPVariants: %v", err)
	}
	if srcW != 800 || srcH != 400 {
		t.Fatalf("expected 800x400, got %dx%d", srcW, srcH)
	}
	if len(variants) != 4 {
		t.Fatalf("expected 4 variants, got %d", len(variants))
	}

	expectedWidths := map[string]int64{
		"thumb_320":    320,
		"card_640":     640,
		"content_1024": 800, // never upscaled past 800
		"hero_1600":    800, // never upscaled past 800
	}
	for _, v := range variants {
		if v.Width != expectedWidths[v.VariantKey] {
			t.Fatalf("variant %s width=%d, want %d", v.VariantKey, v.Width, expectedWidths[v.VariantKey])
		}
		if v.FocalXBPSStr != "2500" || v.FocalYBPSStr != "7500" {
			t.Fatalf("missing ADR-025c focal wire strings on %s", v.VariantKey)
		}
		decoded, err := webp.Decode(bytes.NewReader(v.WebPBytes))
		if err != nil {
			t.Fatalf("webp.Decode(%s) failed: %v", v.VariantKey, err)
		}
		if int64(decoded.Bounds().Dx()) != v.Width || int64(decoded.Bounds().Dy()) != v.Height {
			t.Fatalf("decoded %s bounds %v != %dx%d", v.VariantKey, decoded.Bounds(), v.Width, v.Height)
		}
	}

	// Updating focal point changes thumb_320 square crop digest deterministically
	variantsRight, _, _, err := GenerateWebPVariants(rawPNG, 9500, 7500)
	if err != nil {
		t.Fatalf("GenerateWebPVariants right: %v", err)
	}
	if variantsRight[0].SHA256Hex == variants[0].SHA256Hex {
		t.Fatalf("expected thumb_320 SHA-256 to change when focal_x_bps moves from 2500 to 9500")
	}
}

func TestFocalPointInt64MathAndWCAGAltGate(t *testing.T) {
	rectCenter, err := ComputeFocalCropWindow(1600, 800, 800, 800, 5000, 5000)
	if err != nil || rectCenter.Min.X != 400 || rectCenter.Max.X != 1200 {
		t.Fatalf("unexpected center crop: %v %v", rectCenter, err)
	}
	rectRight, err := ComputeFocalCropWindow(1600, 800, 800, 800, 10000, 0)
	if err != nil || rectRight.Min.X != 800 || rectRight.Max.X != 1600 {
		t.Fatalf("unexpected right crop: %v %v", rectRight, err)
	}
	if _, err := ComputeFocalCropWindow(1600, 800, 800, 800, 10001, 0); err == nil {
		t.Fatalf("expected out-of-range focal_x_bps error")
	}

	if err := ValidateAltText("image/png", "", false); err == nil {
		t.Fatalf("expected WCAG 422 alt-text error for non-decorative image")
	}
	if err := ValidateAltText("image/png", "", true); err != nil {
		t.Fatalf("expected decorative image to pass WCAG gate: %v", err)
	}
	if err := ValidateAltText("application/pdf", "", false); err != nil {
		t.Fatalf("expected PDF to bypass image alt-text gate: %v", err)
	}
}

func TestS3SigV4PresignAndSSRFGuard(t *testing.T) {
	for _, bad := range []string{
		"http://s3.us-east-1.amazonaws.com",
		"https://169.254.169.254/latest/meta-data",
		"https://10.0.0.5/bucket",
		"https://127.0.0.1:9000",
	} {
		if _, err := ValidateRemoteEndpoint(bad, false); err == nil {
			t.Fatalf("expected GRAB-E402 SSRF rejection for %q", bad)
		}
	}

	cfg := StorageConfig{
		Backend:         "b2",
		Endpoint:        "https://s3.us-west-004.backblazeb2.com",
		Region:          "us-west-004",
		Bucket:          "grablab-vault",
		AccessKeyID:     "AKIAEXAMPLE123",
		SecretAccessKey: "secretExampleKey456",
		ForcePathStyle:  true,
	}
	now := time.Date(2026, 12, 6, 12, 0, 0, 0, time.UTC)
	signed, err := PresignS3GetURL(cfg, "ebooks/guide.pdf", 900, now, false)
	if err != nil {
		t.Fatalf("PresignS3GetURL: %v", err)
	}
	if !strings.HasPrefix(signed, "https://s3.us-west-004.backblazeb2.com/grablab-vault/ebooks/guide.pdf?") ||
		!strings.Contains(signed, "X-Amz-Algorithm=AWS4-HMAC-SHA256") ||
		!strings.Contains(signed, "X-Amz-Signature=") {
		t.Fatalf("unexpected SigV4 URL: %s", signed)
	}
}

func TestDownloadTokenAtomicConcurrencyAndFolderDepth(t *testing.T) {
	ctx := context.Background()
	db := setupMediaTestDB(t)
	uid := int64(1)

	// Depth <= 5 enforcement & cycle check
	var prev *string
	for i := 1; i <= 5; i++ {
		fid := "fld_" + string(rune('a'+i))
		f, err := CreateFolderSQLite(ctx, db, MediaFolder{
			ID: fid, ParentID: prev, Slug: "folder-" + string(rune('a'+i)), Name: "Folder", CreatedBy: &uid, CreatedAtMs: 1000, UpdatedAtMs: 1000,
		})
		if err != nil {
			t.Fatalf("create depth %d failed: %v", i, err)
		}
		p := f.ID
		prev = &p
	}
	if _, err := CreateFolderSQLite(ctx, db, MediaFolder{
		ID: "fld_6", ParentID: prev, Slug: "folder-6", Name: "Too Deep", CreatedBy: &uid, CreatedAtMs: 1000, UpdatedAtMs: 1000,
	}); !errors.Is(err, ErrFolderDepthLimit) {
		t.Fatalf("expected ErrFolderDepthLimit, got %v", err)
	}

	rawTok, rec, err := IssueDownloadTokenSQLite(ctx, db, "tok_1", 1, "VIP Pack", "local", 3, 2000000000000, 1700000000000, &uid)
	if err != nil {
		t.Fatalf("IssueDownloadTokenSQLite: %v", err)
	}
	if rawTok == "" || rec.TokenHash == rawTok || len(rec.TokenHash) != 64 {
		t.Fatalf("expected SHA-256 token hash distinct from plaintext token")
	}

	const racers = 16
	var wg sync.WaitGroup
	var mu sync.Mutex
	okCount := 0
	goneCount := 0
	for i := 0; i < racers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, cErr := ConsumeDownloadTokenSQLite(ctx, db, rawTok, 1700000001000)
			mu.Lock()
			defer mu.Unlock()
			if cErr == nil {
				okCount++
			} else if errors.Is(cErr, ErrTokenGone) {
				goneCount++
			}
		}()
	}
	wg.Wait()
	if okCount != 3 || goneCount != 13 {
		t.Fatalf("expected 3 atomic downloads and 13 gone, got ok=%d gone=%d", okCount, goneCount)
	}
}

func TestMigration010ReversibilityAndPostgresParity(t *testing.T) {
	ctx := context.Background()
	db := setupMediaTestDB(t)
	downSQL, err := os.ReadFile(filepath.Join("..", "..", "..", "migrations", "010_power_media.down.sql"))
	if err != nil {
		t.Fatalf("read 010 down.sql: %v", err)
	}
	if _, err := db.ExecContext(ctx, string(downSQL)); err != nil {
		t.Fatalf("execute 010 down.sql: %v", err)
	}
	var cnt int
	if err := db.QueryRow(`SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name IN ('cms_media_folders','cms_media_asset_meta','cms_media_variants','cms_download_tokens')`).Scan(&cnt); err != nil || cnt != 0 {
		t.Fatalf("expected 0 v10 tables after rollback, got %d (%v)", cnt, err)
	}

	pgUp, err := os.ReadFile(filepath.Join("..", "..", "..", "migrations", "010_power_media_postgres.grab"))
	if err != nil {
		t.Fatalf("read pg 010: %v", err)
	}
	pgStr := string(pgUp)
	idx := strings.Index(pgStr, "grablab_v110_power_media_postgres")
	if idx < 0 {
		t.Fatalf("missing v10 block in postgres migration")
	}
	if strings.Contains(strings.ToUpper(pgStr[idx:]), "VARCHAR") {
		t.Fatalf("v10 PostgreSQL schema must use TEXT + BIGINT with zero VARCHAR(n)")
	}
	if !strings.Contains(PostgresInsertFolderSQL(), "$8") || !strings.Contains(PostgresConsumeDownloadTokenSQL(), "$2") {
		t.Fatalf("expected $1..$N parameterized PostgreSQL SQL")
	}
}
