-- What this file does: Reversibly rolls back Milestone 4B SQLite schema v7 tables and indexes (grex_fix_snapshots, grex_site_memory, admin_notifications, site_health_findings, grex_audit_runs).
-- What happens if deleted: Local SQLite schema reversibility tests for migration 007 will fail.

BEGIN TRANSACTION;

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
