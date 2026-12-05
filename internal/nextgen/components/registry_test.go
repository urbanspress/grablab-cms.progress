// What this file does: Verifies Global Synced Components validation, SHA-256 revision rollback integrity, and 006 PostgreSQL migration/.down.sql parity.
// What happens if deleted: Synced Component snapshot safety and 006 migration contract checks will not run in go test.

package components

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/urbanspress/grablab-cms/internal/nextgen/queryloop"
	"github.com/urbanspress/grablab-cms/internal/nextgen/visibility"
)

func TestValidateAndRollbackWithSHA256Snapshot(t *testing.T) {
	v1 := SyncedComponent{
		ID:       "cmp_hero_1",
		Slug:     "site-hero-banner",
		Name:     "Site Hero Banner",
		Category: "hero",
		Tree: visibility.SemanticNode{
			Element: "Section",
			Props:   map[string]any{"class": "grex-hero"},
			Children: []visibility.SemanticNode{
				{Element: "Heading", Props: map[string]any{"level": 1, "text": "Welcome v1"}},
			},
		},
		PropSchema: map[string]PropField{
			"cta_label": {Type: "text", Default: "Start Free"},
		},
		Version: 1,
	}
	if err := ValidateComponent(&v1); err != nil {
		t.Fatalf("ValidateComponent v1 failed: %v", err)
	}
	snap1 := RevisionSnapshot{
		ID:            "rev_cmp_hero_1_v1",
		ComponentID:   v1.ID,
		Version:       1,
		Tree:          v1.Tree,
		PropSchema:    v1.PropSchema,
		ContentSHA256: v1.ContentSHA256,
		ChangeNote:    "Initial snapshot",
		CreatedAtMS:   1700000000000,
	}

	v2 := v1
	v2.Version = 2
	v2.Tree = visibility.SemanticNode{
		Element: "Section",
		Props:   map[string]any{"class": "grex-hero-updated"},
		Children: []visibility.SemanticNode{
			{Element: "Heading", Props: map[string]any{"level": 1, "text": "Welcome v2"}},
		},
	}
	if err := ValidateComponent(&v2); err != nil {
		t.Fatalf("ValidateComponent v2 failed: %v", err)
	}
	if v2.ContentSHA256 == v1.ContentSHA256 {
		t.Fatalf("expected distinct SHA-256 digest on content edit")
	}

	// Tampered snapshot digest must fail closed.
	tampered := snap1
	tampered.ContentSHA256 = strings.Repeat("0", 64)
	if _, _, err := ApplyRollback(v2, tampered, 1700000005000); !queryloop.IsValidationError(err) {
		t.Fatalf("expected ValidationError on tampered SHA-256 snapshot, got %v", err)
	}

	rolledBack, rev3, err := ApplyRollback(v2, snap1, 1700000005000)
	if err != nil {
		t.Fatalf("ApplyRollback failed: %v", err)
	}
	if rolledBack.Version != 3 || rolledBack.ContentSHA256 != v1.ContentSHA256 || rev3.Version != 3 {
		t.Fatalf("unexpected rollback result: ver=%d sha=%s revVer=%d", rolledBack.Version, rolledBack.ContentSHA256, rev3.Version)
	}
}

func TestPostgres006MigrationAndDownSQLContract(t *testing.T) {
	upBytes, err := os.ReadFile(filepath.Join("..", "..", "..", "migrations", "006_nextgen_components_postgres.grab"))
	if err != nil {
		t.Fatalf("read 006_nextgen_components_postgres.grab: %v", err)
	}
	downBytes, err := os.ReadFile(filepath.Join("..", "..", "..", "migrations", "006_nextgen_components_postgres.down.sql"))
	if err != nil {
		t.Fatalf("read 006_nextgen_components_postgres.down.sql: %v", err)
	}

	up := string(upBytes)
	down := string(downBytes)
	for _, tbl := range []string{"synced_components", "synced_component_revisions", "synced_component_usages", "query_loops"} {
		if !strings.Contains(up, "CREATE TABLE IF NOT EXISTS "+tbl) {
			t.Fatalf("missing CREATE TABLE for %s in 006 postgres migration", tbl)
		}
		if !strings.Contains(down, "DROP TABLE IF EXISTS "+tbl) {
			t.Fatalf("missing DROP TABLE for %s in 006 postgres down.sql", tbl)
		}
	}
	if strings.Contains(strings.ToUpper(up), "FLOAT") || strings.Contains(strings.ToUpper(up), "DOUBLE PRECISION") {
		t.Fatalf("forbidden floating-point column in 006 migration")
	}
}
