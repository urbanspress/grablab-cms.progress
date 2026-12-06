-- What this file does: Reversibly rolls back Milestone 5E PostgreSQL 18 schema v12 tables and indexes (cms_system_updates, cms_seo_templates, cms_entry_localizations, cms_locales).
-- What happens if deleted: Automated ADR-024f rollback and schema reversibility verification for migration 012 will fail.

BEGIN;

DROP INDEX IF EXISTS idx_cms_system_updates_status;
DROP INDEX IF EXISTS idx_cms_entry_loc_path;
DROP INDEX IF EXISTS idx_cms_entry_loc_locale;
DROP INDEX IF EXISTS idx_cms_locales_active;

DROP TABLE IF EXISTS cms_system_updates;
DROP TABLE IF EXISTS cms_seo_templates;
DROP TABLE IF EXISTS cms_entry_localizations;
DROP TABLE IF EXISTS cms_locales;

COMMIT;
