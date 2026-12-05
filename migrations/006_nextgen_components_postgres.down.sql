-- What this file does: Reversibly rolls back Milestone 2A PostgreSQL 18 schema v6 tables and indexes (query_loops, synced_component_usages, synced_component_revisions, synced_components).
-- What happens if deleted: Automated ADR-024f rollback and schema reversibility verification for migration 006 will fail.

BEGIN;

DROP INDEX IF EXISTS idx_query_loops_source;
DROP INDEX IF EXISTS idx_synced_component_usages_scope;
DROP INDEX IF EXISTS idx_synced_component_usages_comp;
DROP INDEX IF EXISTS idx_synced_component_revisions_comp;
DROP INDEX IF EXISTS idx_synced_components_category;

DROP TABLE IF EXISTS query_loops;
DROP TABLE IF EXISTS synced_component_usages;
DROP TABLE IF EXISTS synced_component_revisions;
DROP TABLE IF EXISTS synced_components;

COMMIT;
