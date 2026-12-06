-- What this file does: Reversibly rolls back Milestone 5B PostgreSQL 18 schema v9 tables and indexes (cms_entry_revisions, cms_entry_schedules, cms_editorial_reviews).
-- What happens if deleted: Automated ADR-024f rollback and schema reversibility verification for migration 009 will fail.

BEGIN;

DROP INDEX IF EXISTS idx_cms_entry_revisions_entry;
DROP INDEX IF EXISTS idx_cms_entry_schedules_due;
DROP INDEX IF EXISTS idx_cms_editorial_reviews_entry;

DROP TABLE IF EXISTS cms_entry_revisions;
DROP TABLE IF EXISTS cms_entry_schedules;
DROP TABLE IF EXISTS cms_editorial_reviews;

COMMIT;
