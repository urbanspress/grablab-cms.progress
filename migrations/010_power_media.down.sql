-- What this file does: Reversibly rolls back Milestone 5C SQLite schema v10 tables and indexes (cms_download_tokens, cms_media_variants, cms_media_asset_meta, cms_media_folders).
-- What happens if deleted: Local SQLite schema reversibility tests for migration 010 will fail.

BEGIN TRANSACTION;

DROP INDEX IF EXISTS idx_cms_download_tokens_media;
DROP INDEX IF EXISTS idx_cms_media_variants_media;
DROP INDEX IF EXISTS idx_cms_media_asset_meta_folder;
DROP INDEX IF EXISTS idx_cms_media_folders_parent;

DROP TABLE IF EXISTS cms_download_tokens;
DROP TABLE IF EXISTS cms_media_variants;
DROP TABLE IF EXISTS cms_media_asset_meta;
DROP TABLE IF EXISTS cms_media_folders;

COMMIT;
