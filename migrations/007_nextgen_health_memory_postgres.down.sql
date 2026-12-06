-- What this file does: Reversibly rolls back Milestone 4B PostgreSQL 18 schema v7 tables and indexes (grex_fix_snapshots, grex_site_memory, admin_notifications, site_health_findings, grex_audit_runs).
-- What happens if deleted: Automated ADR-024f rollback and schema reversibility verification for migration 007 will fail.

BEGIN;

DROP INDEX IF EXISTS idx_grex_fix_snapshots_finding;
DROP INDEX IF EXISTS idx_grex_site_memory_cat;
DROP INDEX IF EXISTS idx_admin_notifications_role;
DROP INDEX IF EXISTS idx_site_health_findings_audit;
DROP INDEX IF EXISTS idx_grex_audit_runs_created;

DROP TABLE IF EXISTS grex_fix_snapshots;
DROP TABLE IF EXISTS grex_site_memory;
DROP TABLE IF EXISTS admin_notifications;
DROP TABLE IF EXISTS site_health_findings;
DROP TABLE IF EXISTS grex_audit_runs;

COMMIT;
