// What this file does: Implements Milestone 5E SQLite and PostgreSQL 18 ($1..$N) persistence for cms_locales, cms_entry_localizations, cms_seo_templates, and cms_system_updates, including translation drift propagation and safe update snapshot rollback.
// What happens if deleted: Pure-Go database parity, ON DELETE RESTRICT locale checks, drift marking, and updater rollback persistence fail.

package seo

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strconv"
	"strings"
)

// PostgresInsertLocaleSQL returns the parameterized PostgreSQL 18 ($1..$10) insert statement for cms_locales.
func PostgresInsertLocaleSQL() string {
	return `INSERT INTO cms_locales (code, label, native_label, url_prefix, is_default, is_rtl, is_active, sort_order, created_at_ms, updated_at_ms) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`
}

// PostgresInsertLocalizationSQL returns the parameterized PostgreSQL 18 ($1..$21) insert statement for cms_entry_localizations.
func PostgresInsertLocalizationSQL() string {
	return `INSERT INTO cms_entry_localizations (id, entry_id, locale_code, slug, full_path, title, body_html, excerpt, custom_fields_json, meta_title, meta_description, canonical_url, robots_directive, og_image_media_id, schema_type, schema_override_json, translation_status, source_sha256, published_at_ms, created_at_ms, updated_at_ms) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21)`
}

// PostgresUpsertSEOTemplateSQL returns the parameterized PostgreSQL 18 ($1..$8) upsert statement for cms_seo_templates.
func PostgresUpsertSEOTemplateSQL() string {
	return `INSERT INTO cms_seo_templates (id, content_type_slug, title_template, description_template, default_schema_type, default_robots, og_fallback_media_id, updated_at_ms) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (content_type_slug) DO UPDATE SET title_template = EXCLUDED.title_template, description_template = EXCLUDED.description_template, default_schema_type = EXCLUDED.default_schema_type, default_robots = EXCLUDED.default_robots, og_fallback_media_id = EXCLUDED.og_fallback_media_id, updated_at_ms = EXCLUDED.updated_at_ms`
}

// PostgresInsertSystemUpdateSQL returns the parameterized PostgreSQL 18 ($1..$18) insert statement for cms_system_updates.
func PostgresInsertSystemUpdateSQL() string {
	return `INSERT INTO cms_system_updates (id, release_tag, source_repo, release_url, bundle_url, checksums_url, expected_sha256, verified_sha256, snapshot_id, snapshot_sha256, snapshot_manifest_json, down_sql_paths_json, status, error_message, created_by, created_at_ms, applied_at_ms, rolled_back_at_ms, updated_at_ms) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)`
}

// SaveLocaleSQLite creates or updates a locale in cms_locales, ensuring at most one default locale.
func SaveLocaleSQLite(ctx context.Context, db *sql.DB, loc Locale, nowMs int64) (Locale, error) {
	code, err := ValidateBCP47Locale(loc.Code)
	if err != nil {
		return Locale{}, err
	}
	label := strings.TrimSpace(loc.Label)
	if label == "" || len(label) > 80 {
		return Locale{}, errors.New("locale label must be 1..80 characters")
	}
	native := strings.TrimSpace(loc.NativeLabel)
	if native == "" {
		native = label
	}
	prefix, err := NormalizeURLPrefix(code, loc.IsDefault, loc.URLPrefix)
	if err != nil {
		return Locale{}, err
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return Locale{}, err
	}
	defer func() { _ = tx.Rollback() }()

	if loc.IsDefault {
		if _, err := tx.ExecContext(ctx, `UPDATE cms_locales SET is_default = 0, updated_at_ms = ? WHERE code <> ?`, nowMs, code); err != nil {
			return Locale{}, err
		}
		loc.IsActive = true
	}

	if loc.CreatedAtMs <= 0 {
		loc.CreatedAtMs = nowMs
	}
	loc.Code = code
	loc.Label = label
	loc.NativeLabel = native
	loc.URLPrefix = prefix
	loc.UpdatedAtMs = nowMs

	_, err = tx.ExecContext(ctx,
		`INSERT INTO cms_locales (code, label, native_label, url_prefix, is_default, is_rtl, is_active, sort_order, created_at_ms, updated_at_ms)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		 ON CONFLICT(code) DO UPDATE SET
		   label = excluded.label,
		   native_label = excluded.native_label,
		   url_prefix = excluded.url_prefix,
		   is_default = excluded.is_default,
		   is_rtl = excluded.is_rtl,
		   is_active = excluded.is_active,
		   sort_order = excluded.sort_order,
		   updated_at_ms = excluded.updated_at_ms`,
		loc.Code, loc.Label, loc.NativeLabel, loc.URLPrefix,
		boolToInt64(loc.IsDefault), boolToInt64(loc.IsRTL), boolToInt64(loc.IsActive),
		loc.SortOrder, loc.CreatedAtMs, loc.UpdatedAtMs,
	)
	if err != nil {
		return Locale{}, err
	}
	if err := tx.Commit(); err != nil {
		return Locale{}, err
	}
	loc.SortOrderStr = strconv.FormatInt(loc.SortOrder, 10)
	loc.CreatedAtStr = strconv.FormatInt(loc.CreatedAtMs, 10)
	loc.UpdatedAtStr = strconv.FormatInt(loc.UpdatedAtMs, 10)
	return loc, nil
}

// DeleteLocaleSQLite deletes a non-default locale if zero cms_entry_localizations reference it.
func DeleteLocaleSQLite(ctx context.Context, db *sql.DB, code string) error {
	norm, err := ValidateBCP47Locale(code)
	if err != nil {
		return err
	}
	var isDef int64
	if err := db.QueryRowContext(ctx, `SELECT is_default FROM cms_locales WHERE code = ?`, norm).Scan(&isDef); err != nil {
		return err
	}
	if isDef == 1 {
		return errors.New("cannot delete default locale")
	}
	var cnt int64
	if err := db.QueryRowContext(ctx, `SELECT count(*) FROM cms_entry_localizations WHERE locale_code = ?`, norm).Scan(&cnt); err != nil {
		return err
	}
	if cnt > 0 {
		return ErrLocaleInUse
	}
	_, err = db.ExecContext(ctx, `DELETE FROM cms_locales WHERE code = ?`, norm)
	return err
}

// UpsertLocalizationSQLite creates or updates a cms_entry_localizations row.
func UpsertLocalizationSQLite(ctx context.Context, db *sql.DB, in EntryLocalization, baseFullPath string, nowMs int64) (EntryLocalization, error) {
	code, err := ValidateBCP47Locale(in.LocaleCode)
	if err != nil {
		return EntryLocalization{}, err
	}
	var urlPrefix string
	var isDefInt int64
	if err := db.QueryRowContext(ctx, `SELECT url_prefix, is_default FROM cms_locales WHERE code = ?`, code).Scan(&urlPrefix, &isDefInt); err != nil {
		return EntryLocalization{}, fmt.Errorf("locale %s not found: %w", code, err)
	}
	fullPath, err := ComputeLocalizedFullPath(code, isDefInt == 1, urlPrefix, baseFullPath, in.Slug)
	if err != nil {
		return EntryLocalization{}, err
	}
	schemaType, err := NormalizeSchemaType(in.SchemaType)
	if err != nil {
		return EntryLocalization{}, err
	}
	st := strings.TrimSpace(in.TranslationStatus)
	if st == "" {
		st = "draft"
	}
	if st != "draft" && st != "in_review" && st != "published" && st != "needs_update" {
		return EntryLocalization{}, errors.New("invalid translation_status")
	}
	id := strings.TrimSpace(in.ID)
	if id == "" {
		id = fmt.Sprintf("eloc_%d_%s", in.EntryID, strings.ToLower(code))
	}
	pubMs := in.PublishedAtMs
	if st == "published" && pubMs <= 0 {
		pubMs = nowMs
	}
	createdMs := in.CreatedAtMs
	if createdMs <= 0 {
		createdMs = nowMs
	}
	robots := strings.TrimSpace(in.RobotsDirective)
	if robots == "" {
		robots = "index,follow"
	}
	cfJSON := strings.TrimSpace(in.CustomFieldsJSON)
	if cfJSON == "" {
		cfJSON = "{}"
	}
	ovJSON := strings.TrimSpace(in.SchemaOverrideJSON)
	if ovJSON == "" {
		ovJSON = "{}"
	}

	_, err = db.ExecContext(ctx,
		`INSERT INTO cms_entry_localizations (
		   id, entry_id, locale_code, slug, full_path, title, body_html, excerpt,
		   custom_fields_json, meta_title, meta_description, canonical_url, robots_directive,
		   og_image_media_id, schema_type, schema_override_json, translation_status,
		   source_sha256, published_at_ms, created_at_ms, updated_at_ms
		 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		 ON CONFLICT(entry_id, locale_code) DO UPDATE SET
		   slug = excluded.slug,
		   full_path = excluded.full_path,
		   title = excluded.title,
		   body_html = excluded.body_html,
		   excerpt = excluded.excerpt,
		   custom_fields_json = excluded.custom_fields_json,
		   meta_title = excluded.meta_title,
		   meta_description = excluded.meta_description,
		   canonical_url = excluded.canonical_url,
		   robots_directive = excluded.robots_directive,
		   og_image_media_id = excluded.og_image_media_id,
		   schema_type = excluded.schema_type,
		   schema_override_json = excluded.schema_override_json,
		   translation_status = excluded.translation_status,
		   source_sha256 = excluded.source_sha256,
		   published_at_ms = excluded.published_at_ms,
		   updated_at_ms = excluded.updated_at_ms`,
		id, in.EntryID, code, in.Slug, fullPath, in.Title, in.BodyHTML, in.Excerpt,
		cfJSON, in.MetaTitle, in.MetaDescription, in.CanonicalURL, robots,
		in.OGImageMediaID, schemaType, ovJSON, st, in.SourceSHA256, pubMs, createdMs, nowMs,
	)
	if err != nil {
		return EntryLocalization{}, err
	}
	in.ID = id
	in.EntryIDStr = strconv.FormatInt(in.EntryID, 10)
	in.LocaleCode = code
	in.FullPath = fullPath
	in.SchemaType = schemaType
	in.TranslationStatus = st
	in.PublishedAtMs = pubMs
	in.PublishedAtStr = strconv.FormatInt(pubMs, 10)
	in.CreatedAtMs = createdMs
	in.CreatedAtStr = strconv.FormatInt(createdMs, 10)
	in.UpdatedAtMs = nowMs
	in.UpdatedAtStr = strconv.FormatInt(nowMs, 10)
	return in, nil
}

// MarkSiblingLocalizationsNeedsUpdate marks published localizations as needs_update when the default entry changes.
func MarkSiblingLocalizationsNeedsUpdate(ctx context.Context, db *sql.DB, entryID int64, latestSourceSHA256 string, nowMs int64) (int64, error) {
	res, err := db.ExecContext(ctx,
		`UPDATE cms_entry_localizations
		 SET translation_status = 'needs_update', updated_at_ms = ?
		 WHERE entry_id = ? AND translation_status = 'published' AND source_sha256 <> ?`,
		nowMs, entryID, latestSourceSHA256,
	)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

// SaveAndApplySystemUpdateSQLite records a verified release check, stages its pre-update snapshot, and supports 1-click rollback.
func SaveSystemUpdateSQLite(ctx context.Context, db *sql.DB, u SystemUpdateRecord) error {
	_, err := db.ExecContext(ctx,
		`INSERT INTO cms_system_updates (
		   id, release_tag, source_repo, release_url, bundle_url, checksums_url,
		   expected_sha256, verified_sha256, snapshot_id, snapshot_sha256,
		   snapshot_manifest_json, down_sql_paths_json, status, error_message,
		   created_by, created_at_ms, applied_at_ms, rolled_back_at_ms, updated_at_ms
		 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		 ON CONFLICT(id) DO UPDATE SET
		   verified_sha256 = excluded.verified_sha256,
		   snapshot_id = excluded.snapshot_id,
		   snapshot_sha256 = excluded.snapshot_sha256,
		   snapshot_manifest_json = excluded.snapshot_manifest_json,
		   down_sql_paths_json = excluded.down_sql_paths_json,
		   status = excluded.status,
		   error_message = excluded.error_message,
		   applied_at_ms = excluded.applied_at_ms,
		   rolled_back_at_ms = excluded.rolled_back_at_ms,
		   updated_at_ms = excluded.updated_at_ms`,
		u.ID, u.ReleaseTag, u.SourceRepo, u.ReleaseURL, u.BundleURL, u.ChecksumsURL,
		u.ExpectedSHA256, u.VerifiedSHA256, u.SnapshotID, u.SnapshotSHA256,
		u.SnapshotManifestJSON, u.DownSQLPathsJSON, u.Status, u.ErrorMessage,
		u.CreatedBy, u.CreatedAtMs, u.AppliedAtMs, u.RolledBackAtMs, u.UpdatedAtMs,
	)
	return err
}

func boolToInt64(v bool) int64 {
	if v {
		return 1
	}
	return 0
}
