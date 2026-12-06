// What this file does: Implements Milestone 5C SQLite and PostgreSQL 18 ($1..$N) persistence for media folders (depth <= 5, cycle-checked), asset focal-point metadata, WebP variants, and atomic SHA-256 expiring download tokens.
// What happens if deleted: Pure-Go database parity, atomic download-token consumption, and folder hierarchy checks for Milestone 5C fail.

package media

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"strconv"
	"strings"
)

var (
	ErrTokenGone        = errors.New("download token expired, revoked, or exhausted")
	ErrFolderDepthLimit = errors.New("folder depth exceeds maximum of 5 levels")
	ErrFolderCycle      = errors.New("folder hierarchy cycle detected")
)

// MediaFolder models a cms_media_folders row with ADR-025c base-10 strings.
type MediaFolder struct {
	ID           string  `json:"id"`
	ParentID     *string `json:"parent_id,omitempty"`
	Slug         string  `json:"slug"`
	Name         string  `json:"name"`
	SortOrder    int64   `json:"sort_order"`
	SortOrderStr string  `json:"sort_order_str"`
	CreatedBy    *int64  `json:"created_by,omitempty"`
	CreatedAtMs  int64   `json:"created_at_ms"`
	CreatedAtStr string  `json:"created_at_ms_str"`
	UpdatedAtMs  int64   `json:"updated_at_ms"`
	UpdatedAtStr string  `json:"updated_at_ms_str"`
}

// MediaAssetMeta models a cms_media_asset_meta row.
type MediaAssetMeta struct {
	MediaID         int64   `json:"media_id"`
	MediaIDStr      string  `json:"media_id_str"`
	FolderID        *string `json:"folder_id,omitempty"`
	FocalXBPS       int64   `json:"focal_x_bps"`
	FocalXBPSStr    string  `json:"focal_x_bps_str"`
	FocalYBPS       int64   `json:"focal_y_bps"`
	FocalYBPSStr    string  `json:"focal_y_bps_str"`
	StorageBackend  string  `json:"storage_backend"`
	RemoteObjectKey string  `json:"remote_object_key"`
	UpdatedAtMs     int64   `json:"updated_at_ms"`
	UpdatedAtStr    string  `json:"updated_at_ms_str"`
}

// DownloadToken models a cms_download_tokens row (never exposing raw bearer token after creation).
type DownloadToken struct {
	ID                   string `json:"id"`
	MediaID              int64  `json:"media_id"`
	MediaIDStr           string `json:"media_id_str"`
	TokenHash            string `json:"token_hash"`
	Label                string `json:"label"`
	StorageBackend       string `json:"storage_backend"`
	MaxDownloads         int64  `json:"max_downloads"`
	MaxDownloadsStr      string `json:"max_downloads_str"`
	RemainingDownloads   int64  `json:"remaining_downloads"`
	RemainingDownloadsStr string `json:"remaining_downloads_str"`
	ExpiresAtMs          int64  `json:"expires_at_ms"`
	ExpiresAtMsStr       string `json:"expires_at_ms_str"`
	IsRevoked            bool   `json:"is_revoked"`
	CreatedBy            *int64 `json:"created_by,omitempty"`
	CreatedAtMs          int64  `json:"created_at_ms"`
	CreatedAtMsStr       string `json:"created_at_ms_str"`
	LastUsedAtMs         int64  `json:"last_used_at_ms"`
	LastUsedAtMsStr      string `json:"last_used_at_ms_str"`
}

// GenerateDownloadToken returns a 32-byte URL-safe raw bearer token and its lowercase SHA-256 hex digest.
func GenerateDownloadToken() (rawToken string, tokenHash string, err error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", "", err
	}
	rawToken = base64.RawURLEncoding.EncodeToString(buf)
	return rawToken, HashDownloadToken(rawToken), nil
}

// HashDownloadToken returns the SHA-256 hex digest of a raw download token.
func HashDownloadToken(rawToken string) string {
	sum := sha256.Sum256([]byte(rawToken))
	return hex.EncodeToString(sum[:])
}

// PostgresInsertFolderSQL returns the parameterized PostgreSQL 18 ($1..$8) insert statement for cms_media_folders.
func PostgresInsertFolderSQL() string {
	return `INSERT INTO cms_media_folders (id, parent_id, slug, name, sort_order, created_by, created_at_ms, updated_at_ms) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`
}

// PostgresUpsertAssetMetaSQL returns the parameterized PostgreSQL 18 ($1..$7) upsert statement for cms_media_asset_meta.
func PostgresUpsertAssetMetaSQL() string {
	return `INSERT INTO cms_media_asset_meta (media_id, folder_id, focal_x_bps, focal_y_bps, storage_backend, remote_object_key, updated_at_ms) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (media_id) DO UPDATE SET folder_id = EXCLUDED.folder_id, focal_x_bps = EXCLUDED.focal_x_bps, focal_y_bps = EXCLUDED.focal_y_bps, storage_backend = EXCLUDED.storage_backend, remote_object_key = EXCLUDED.remote_object_key, updated_at_ms = EXCLUDED.updated_at_ms`
}

// PostgresInsertVariantSQL returns the parameterized PostgreSQL 18 ($1..$12) insert statement for cms_media_variants.
func PostgresInsertVariantSQL() string {
	return `INSERT INTO cms_media_variants (id, media_id, variant_key, format, width, height, byte_size, storage_path, focal_x_bps, focal_y_bps, sha256_hex, created_at_ms) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`
}

// PostgresInsertDownloadTokenSQL returns the parameterized PostgreSQL 18 ($1..$12) insert statement for cms_download_tokens.
func PostgresInsertDownloadTokenSQL() string {
	return `INSERT INTO cms_download_tokens (id, media_id, token_hash, label, storage_backend, max_downloads, remaining_downloads, expires_at_ms, is_revoked, created_by, created_at_ms, last_used_at_ms) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`
}

// PostgresConsumeDownloadTokenSQL returns the atomic PostgreSQL 18 ($1..$2) decrement query with RETURNING.
func PostgresConsumeDownloadTokenSQL() string {
	return `UPDATE cms_download_tokens SET remaining_downloads = remaining_downloads - 1, last_used_at_ms = $1 WHERE token_hash = $2 AND is_revoked = 0 AND expires_at_ms > $1 AND remaining_downloads > 0 RETURNING id, media_id, storage_backend, remaining_downloads, expires_at_ms`
}

// PostgresRevokeDownloadTokenSQL returns the parameterized PostgreSQL 18 ($1..$2) revoke statement.
func PostgresRevokeDownloadTokenSQL() string {
	return `UPDATE cms_download_tokens SET is_revoked = 1, last_used_at_ms = $1 WHERE id = $2`
}

// CheckFolderHierarchy verifies folder depth <= 5 and detects cycles when assigning parentID to selfID.
func CheckFolderHierarchy(ctx context.Context, db *sql.DB, selfID string, parentID *string) (int64, error) {
	if parentID == nil || strings.TrimSpace(*parentID) == "" {
		return 1, nil
	}
	cur := strings.TrimSpace(*parentID)
	seen := map[string]bool{}
	if selfID != "" {
		seen[selfID] = true
	}
	var depth int64 = 1
	for cur != "" {
		if seen[cur] {
			return 0, ErrFolderCycle
		}
		seen[cur] = true
		depth++
		if depth > MaxFolderDepth {
			return 0, ErrFolderDepthLimit
		}
		var next sql.NullString
		err := db.QueryRowContext(ctx, `SELECT parent_id FROM cms_media_folders WHERE id = ?`, cur).Scan(&next)
		if err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return 0, fmt.Errorf("parent folder %q not found", cur)
			}
			return 0, err
		}
		if next.Valid {
			cur = strings.TrimSpace(next.String)
		} else {
			cur = ""
		}
	}
	return depth, nil
}

// CreateFolderSQLite validates slug, depth <= 5, and inserts a cms_media_folders row.
func CreateFolderSQLite(ctx context.Context, db *sql.DB, f MediaFolder) (MediaFolder, error) {
	slug, err := ValidateFolderSlug(f.Slug)
	if err != nil {
		return MediaFolder{}, err
	}
	name := strings.TrimSpace(f.Name)
	if name == "" || len(name) > 120 {
		return MediaFolder{}, errors.New("folder name must be 1..120 characters")
	}
	if _, err := CheckFolderHierarchy(ctx, db, f.ID, f.ParentID); err != nil {
		return MediaFolder{}, err
	}
	var parentVal any
	if f.ParentID != nil && strings.TrimSpace(*f.ParentID) != "" {
		p := strings.TrimSpace(*f.ParentID)
		parentVal = p
		f.ParentID = &p
	} else {
		f.ParentID = nil
	}
	var createdByVal any
	if f.CreatedBy != nil {
		createdByVal = *f.CreatedBy
	}
	_, err = db.ExecContext(ctx,
		`INSERT INTO cms_media_folders (id, parent_id, slug, name, sort_order, created_by, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		f.ID, parentVal, slug, name, f.SortOrder, createdByVal, f.CreatedAtMs, f.UpdatedAtMs,
	)
	if err != nil {
		return MediaFolder{}, err
	}
	f.Slug = slug
	f.Name = name
	f.SortOrderStr = strconv.FormatInt(f.SortOrder, 10)
	f.CreatedAtStr = strconv.FormatInt(f.CreatedAtMs, 10)
	f.UpdatedAtStr = strconv.FormatInt(f.UpdatedAtMs, 10)
	return f, nil
}

// UpsertAssetMetaAndVariantsSQLite atomically updates cms_media_asset_meta and replaces cms_media_variants.
func UpsertAssetMetaAndVariantsSQLite(ctx context.Context, db *sql.DB, meta MediaAssetMeta, variants []GeneratedVariant, storagePaths map[string]string) error {
	if _, _, err := ValidateFocalBPS(meta.FocalXBPS, meta.FocalYBPS); err != nil {
		return err
	}
	if meta.StorageBackend == "" {
		meta.StorageBackend = "local"
	}
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	var folderVal any
	if meta.FolderID != nil && strings.TrimSpace(*meta.FolderID) != "" {
		folderVal = strings.TrimSpace(*meta.FolderID)
	}
	_, err = tx.ExecContext(ctx,
		`INSERT INTO cms_media_asset_meta (media_id, folder_id, focal_x_bps, focal_y_bps, storage_backend, remote_object_key, updated_at_ms)
		 VALUES (?, ?, ?, ?, ?, ?, ?)
		 ON CONFLICT(media_id) DO UPDATE SET
		   folder_id = excluded.folder_id,
		   focal_x_bps = excluded.focal_x_bps,
		   focal_y_bps = excluded.focal_y_bps,
		   storage_backend = excluded.storage_backend,
		   remote_object_key = excluded.remote_object_key,
		   updated_at_ms = excluded.updated_at_ms`,
		meta.MediaID, folderVal, meta.FocalXBPS, meta.FocalYBPS, meta.StorageBackend, meta.RemoteObjectKey, meta.UpdatedAtMs,
	)
	if err != nil {
		return err
	}

	if _, err := tx.ExecContext(ctx, `DELETE FROM cms_media_variants WHERE media_id = ?`, meta.MediaID); err != nil {
		return err
	}
	for i, v := range variants {
		sp := storagePaths[v.VariantKey]
		if sp == "" {
			sp = fmt.Sprintf("var_%d_%s.webp.b64", meta.MediaID, v.VariantKey)
		}
		vid := fmt.Sprintf("mvar_%d_%s_%d", meta.MediaID, v.VariantKey, i)
		_, err := tx.ExecContext(ctx,
			`INSERT INTO cms_media_variants (id, media_id, variant_key, format, width, height, byte_size, storage_path, focal_x_bps, focal_y_bps, sha256_hex, created_at_ms)
			 VALUES (?, ?, ?, 'webp', ?, ?, ?, ?, ?, ?, ?, ?)`,
			vid, meta.MediaID, v.VariantKey, v.Width, v.Height, v.ByteSize, sp, v.FocalXBPS, v.FocalYBPS, v.SHA256Hex, meta.UpdatedAtMs,
		)
		if err != nil {
			return err
		}
	}
	return tx.Commit()
}

// IssueDownloadTokenSQLite generates a fresh SHA-256 hashed download token and stores only its hash.
func IssueDownloadTokenSQLite(ctx context.Context, db *sql.DB, id string, mediaID int64, label, backend string, maxDownloads, expiresAtMs, nowMs int64, createdBy *int64) (rawToken string, rec DownloadToken, err error) {
	if maxDownloads < 1 || maxDownloads > 100000 {
		return "", DownloadToken{}, errors.New("max_downloads must be between 1 and 100000")
	}
	if expiresAtMs <= nowMs {
		return "", DownloadToken{}, errors.New("expires_at_ms must be in the future")
	}
	if backend == "" {
		backend = "local"
	}
	rawToken, tokHash, err := GenerateDownloadToken()
	if err != nil {
		return "", DownloadToken{}, err
	}
	var cb any
	if createdBy != nil {
		cb = *createdBy
	}
	_, err = db.ExecContext(ctx,
		`INSERT INTO cms_download_tokens (id, media_id, token_hash, label, storage_backend, max_downloads, remaining_downloads, expires_at_ms, is_revoked, created_by, created_at_ms, last_used_at_ms)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 0)`,
		id, mediaID, tokHash, strings.TrimSpace(label), backend, maxDownloads, maxDownloads, expiresAtMs, cb, nowMs,
	)
	if err != nil {
		return "", DownloadToken{}, err
	}
	rec = DownloadToken{
		ID:                    id,
		MediaID:               mediaID,
		MediaIDStr:            strconv.FormatInt(mediaID, 10),
		TokenHash:             tokHash,
		Label:                 strings.TrimSpace(label),
		StorageBackend:        backend,
		MaxDownloads:          maxDownloads,
		MaxDownloadsStr:       strconv.FormatInt(maxDownloads, 10),
		RemainingDownloads:    maxDownloads,
		RemainingDownloadsStr: strconv.FormatInt(maxDownloads, 10),
		ExpiresAtMs:           expiresAtMs,
		ExpiresAtMsStr:        strconv.FormatInt(expiresAtMs, 10),
		IsRevoked:             false,
		CreatedBy:             createdBy,
		CreatedAtMs:           nowMs,
		CreatedAtMsStr:        strconv.FormatInt(nowMs, 10),
		LastUsedAtMs:          0,
		LastUsedAtMsStr:       "0",
	}
	return rawToken, rec, nil
}

// ConsumeDownloadTokenSQLite atomically decrements remaining_downloads if active, unrevoked, and unexpired.
func ConsumeDownloadTokenSQLite(ctx context.Context, db *sql.DB, rawToken string, nowMs int64) (DownloadToken, error) {
	tokHash := HashDownloadToken(rawToken)
	res, err := db.ExecContext(ctx,
		`UPDATE cms_download_tokens
		 SET remaining_downloads = remaining_downloads - 1, last_used_at_ms = ?
		 WHERE token_hash = ? AND is_revoked = 0 AND expires_at_ms > ? AND remaining_downloads > 0`,
		nowMs, tokHash, nowMs,
	)
	if err != nil {
		return DownloadToken{}, err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return DownloadToken{}, err
	}
	if n == 0 {
		return DownloadToken{}, ErrTokenGone
	}
	var out DownloadToken
	var revokedInt int64
	err = db.QueryRowContext(ctx,
		`SELECT id, media_id, token_hash, label, storage_backend, max_downloads, remaining_downloads, expires_at_ms, is_revoked, created_at_ms, last_used_at_ms
		 FROM cms_download_tokens WHERE token_hash = ?`,
		tokHash,
	).Scan(
		&out.ID, &out.MediaID, &out.TokenHash, &out.Label, &out.StorageBackend,
		&out.MaxDownloads, &out.RemainingDownloads, &out.ExpiresAtMs, &revokedInt,
		&out.CreatedAtMs, &out.LastUsedAtMs,
	)
	if err != nil {
		return DownloadToken{}, err
	}
	out.IsRevoked = revokedInt == 1
	out.MediaIDStr = strconv.FormatInt(out.MediaID, 10)
	out.MaxDownloadsStr = strconv.FormatInt(out.MaxDownloads, 10)
	out.RemainingDownloadsStr = strconv.FormatInt(out.RemainingDownloads, 10)
	out.ExpiresAtMsStr = strconv.FormatInt(out.ExpiresAtMs, 10)
	out.CreatedAtMsStr = strconv.FormatInt(out.CreatedAtMs, 10)
	out.LastUsedAtMsStr = strconv.FormatInt(out.LastUsedAtMs, 10)
	return out, nil
}

// RevokeDownloadTokenSQLite immediately marks a download token revoked.
func RevokeDownloadTokenSQLite(ctx context.Context, db *sql.DB, tokenID string, nowMs int64) (bool, error) {
	res, err := db.ExecContext(ctx,
		`UPDATE cms_download_tokens SET is_revoked = 1, last_used_at_ms = ? WHERE id = ?`,
		nowMs, tokenID,
	)
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n > 0, err
}
