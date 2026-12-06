-- What this file does: Reversibly rolls back Milestone 5A PostgreSQL 18 schema v8 tables and indexes (cms_form_submissions, cms_form_fields, cms_forms).
-- What happens if deleted: Automated ADR-024f rollback and schema reversibility verification for migration 008 will fail.

BEGIN;

DROP INDEX IF EXISTS idx_cms_form_submissions_form;
DROP INDEX IF EXISTS idx_cms_form_fields_sort;
DROP INDEX IF EXISTS idx_cms_forms_status;

DROP TABLE IF EXISTS cms_form_submissions;
DROP TABLE IF EXISTS cms_form_fields;
DROP TABLE IF EXISTS cms_forms;

COMMIT;
