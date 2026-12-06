-- What this file does: Reversibly rolls back Milestone 5D SQLite schema v11 tables and indexes (cms_not_found_logs, cms_redirects, cms_menu_items, cms_menus).
-- What happens if deleted: Local SQLite schema reversibility tests for migration 011 will fail.

BEGIN TRANSACTION;

DROP INDEX IF EXISTS idx_cms_not_found_hits;
DROP INDEX IF EXISTS idx_cms_redirects_active;
DROP INDEX IF EXISTS idx_cms_menu_items_tree;
DROP INDEX IF EXISTS idx_cms_menus_location;

DROP TABLE IF EXISTS cms_not_found_logs;
DROP TABLE IF EXISTS cms_redirects;
DROP TABLE IF EXISTS cms_menu_items;
DROP TABLE IF EXISTS cms_menus;

COMMIT;
