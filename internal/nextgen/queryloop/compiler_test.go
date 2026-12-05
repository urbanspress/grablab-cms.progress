// What this file does: Verifies Query Loop PostgreSQL 18 ($1..$N) compilation, SQL injection rejection, exact int64 math, pgx/v5 execution contract, and SQLite DB parity.
// What happens if deleted: Automated Go unit tests for Visual Query Loop security and SQL compilation will not run.

package queryloop

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	_ "modernc.org/sqlite"
)

type fakePgxRows struct {
	cols []pgconn.FieldDescription
	data [][]any
	idx  int
}

func (r *fakePgxRows) Close()                                       {}
func (r *fakePgxRows) Err() error                                   { return nil }
func (r *fakePgxRows) CommandTag() pgconn.CommandTag                { return pgconn.CommandTag{} }
func (r *fakePgxRows) FieldDescriptions() []pgconn.FieldDescription { return r.cols }
func (r *fakePgxRows) Next() bool {
	if r.idx >= len(r.data) {
		return false
	}
	r.idx++
	return true
}
func (r *fakePgxRows) Scan(_ ...any) error { return nil }
func (r *fakePgxRows) Values() ([]any, error) {
	return r.data[r.idx-1], nil
}
func (r *fakePgxRows) RawValues() [][]byte { return nil }
func (r *fakePgxRows) Conn() *pgx.Conn     { return nil }
func (r *fakePgxRows) TypeMap() *pgtype.Map { return nil }

type capturePgxQuerier struct {
	gotSQL  string
	gotArgs []any
	rows    pgx.Rows
}

func (q *capturePgxQuerier) Query(_ context.Context, sqlStr string, args ...any) (pgx.Rows, error) {
	q.gotSQL = sqlStr
	q.gotArgs = append([]any(nil), args...)
	return q.rows, nil
}

func TestCompilePostgresParameterizedAndWhereExists(t *testing.T) {
	desc := QueryDescriptor{
		SourceTable:     "products",
		ContentTypeSlug: "product",
		TaxonomyTerms: []TaxonomyTermFilter{
			{Taxonomy: "category", TermSlug: "guides"},
		},
		Filters: []FilterPredicate{
			{Field: "status", Op: "eq", Value: "published"},
			{Field: "price_cents", Op: "gte", Value: "1995"},
			{Field: "kind", Op: "in", Value: []string{"physical", "digital"}},
			{Field: "title", Op: "contains", Value: "100%_Kit"},
		},
		Sort:               []SortSpec{{Field: "price_cents", Dir: "asc"}},
		Limit:              12,
		Offset:             24,
		StatementTimeoutMS: 2000,
	}

	compiled, err := CompilePostgres(desc)
	if err != nil {
		t.Fatalf("CompilePostgres failed: %v", err)
	}

	if !strings.Contains(compiled.SQL, "EXISTS (SELECT 1 FROM entry_terms et") {
		t.Fatalf("expected WHERE EXISTS taxonomy subquery, got: %s", compiled.SQL)
	}
	if strings.Contains(strings.ToUpper(compiled.SQL), "SELECT DISTINCT") {
		t.Fatalf("unexpected SELECT DISTINCT in SQL: %s", compiled.SQL)
	}
	for i := 1; i <= len(compiled.Args); i++ {
		tok := fmt.Sprintf("$%d", i)
		if !strings.Contains(compiled.SQL, tok) {
			t.Fatalf("missing parameter %s in SQL: %s", tok, compiled.SQL)
		}
	}
	if !strings.HasSuffix(compiled.SQL, "LIMIT $9 OFFSET $10") {
		t.Fatalf("unexpected LIMIT/OFFSET placeholders: %s", compiled.SQL)
	}
	if len(compiled.Args) != 10 {
		t.Fatalf("expected 10 args, got %d (%#v)", len(compiled.Args), compiled.Args)
	}
	if price, ok := compiled.Args[4].(int64); !ok || price != 1995 {
		t.Fatalf("expected exact int64 1995, got %#v (%T)", compiled.Args[4], compiled.Args[4])
	}
	if compiled.Args[7] != `%100\%\_Kit%` {
		t.Fatalf("expected escaped LIKE pattern, got %#v", compiled.Args[7])
	}
	if len(compiled.DescriptorSHA256) != 64 {
		t.Fatalf("expected 64-char sha256, got %q", compiled.DescriptorSHA256)
	}
}

func TestRejectsSQLInjectionAndUnallowlistedIdentifiers(t *testing.T) {
	badCases := []QueryDescriptor{
		{SourceTable: "users"},
		{SourceTable: "entries; DROP TABLE users--"},
		{SourceTable: "entries", Filters: []FilterPredicate{{Field: "password_hash", Op: "eq", Value: "x"}}},
		{SourceTable: "entries", Filters: []FilterPredicate{{Field: "title = '1' OR '1'", Op: "eq", Value: "x"}}},
		{SourceTable: "entries", Filters: []FilterPredicate{{Field: "status", Op: "UNION SELECT", Value: "x"}}},
		{SourceTable: "products", Filters: []FilterPredicate{{Field: "price_cents", Op: "gte", Value: "19.95"}}},
		{SourceTable: "products", Filters: []FilterPredicate{{Field: "price_cents", Op: "gte", Value: json.Number("19.95")}}},
		{SourceTable: "entries", Sort: []SortSpec{{Field: "id; DELETE FROM entries", Dir: "asc"}}},
		{SourceTable: "entries", Sort: []SortSpec{{Field: "title", Dir: "SIDEWAYS"}}},
		{SourceTable: "entries", Limit: 500},
		{SourceTable: "entries", StatementTimeoutMS: 30000},
		{SourceTable: "entries", LoopDepth: 4},
	}

	for idx, tc := range badCases {
		_, err := CompilePostgres(tc)
		if err == nil {
			t.Fatalf("case %d unexpectedly succeeded: %#v", idx, tc)
		}
		if !IsValidationError(err) {
			t.Fatalf("case %d expected ValidationError (422), got %T: %v", idx, err, err)
		}
	}
}

func TestExecutePostgresPgxContract(t *testing.T) {
	fakeRows := &fakePgxRows{
		cols: []pgconn.FieldDescription{
			{Name: "id"},
			{Name: "price_cents"},
		},
		data: [][]any{
			{int64(7), int64(2495)},
		},
	}
	q := &capturePgxQuerier{rows: fakeRows}
	compiled, rows, err := ExecutePostgres(context.Background(), q, QueryDescriptor{
		SourceTable: "products",
		Filters:     []FilterPredicate{{Field: "price_cents", Op: "eq", Value: int64(2495)}},
		Limit:       5,
	})
	if err != nil {
		t.Fatalf("ExecutePostgres failed: %v", err)
	}
	if q.gotSQL != compiled.SQL || len(q.gotArgs) != 3 {
		t.Fatalf("pgx querier received unexpected SQL/args: %s %#v", q.gotSQL, q.gotArgs)
	}
	if len(rows) != 1 || rows[0]["price_cents"] != int64(2495) {
		t.Fatalf("unexpected returned rows: %#v", rows)
	}
	if got := FormatCentsWire(rows[0]["price_cents"].(int64)); got != "24.95" {
		t.Fatalf("expected ADR-025c 24.95, got %s", got)
	}
}

func TestSQLiteExecutionParityWithWhereExists(t *testing.T) {
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	defer db.Close()

	schema := `
	CREATE TABLE content_types (id INTEGER PRIMARY KEY, slug TEXT NOT NULL);
	CREATE TABLE entries (id INTEGER PRIMARY KEY, content_type_id INTEGER NOT NULL, slug TEXT NOT NULL, full_path TEXT NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL, author_id INTEGER, published_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
	CREATE TABLE taxonomies (id INTEGER PRIMARY KEY, slug TEXT NOT NULL);
	CREATE TABLE terms (id INTEGER PRIMARY KEY, taxonomy_id INTEGER NOT NULL, slug TEXT NOT NULL);
	CREATE TABLE entry_terms (entry_id INTEGER NOT NULL, term_id INTEGER NOT NULL, PRIMARY KEY(entry_id, term_id));
	INSERT INTO content_types (id, slug) VALUES (1, 'post');
	INSERT INTO entries (id, content_type_id, slug, full_path, title, status, author_id, published_at, created_at, updated_at) VALUES
	  (1, 1, 'hello-world', '/hello-world', 'Hello World', 'published', 1, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'),
	  (2, 1, 'draft-post', '/draft-post', 'Secret Draft', 'draft', 1, NULL, '2026-12-02T00:00:00Z', '2026-12-02T00:00:00Z');
	INSERT INTO taxonomies (id, slug) VALUES (1, 'category');
	INSERT INTO terms (id, taxonomy_id, slug) VALUES (10, 1, 'guides'), (11, 1, 'news');
	INSERT INTO entry_terms (entry_id, term_id) VALUES (1, 10), (1, 11);
	`
	if _, err := db.Exec(schema); err != nil {
		t.Fatalf("seed sqlite: %v", err)
	}

	compiled, err := CompileSQLite(QueryDescriptor{
		SourceTable:     "entries",
		ContentTypeSlug: "post",
		TaxonomyTerms:   []TaxonomyTermFilter{{Taxonomy: "category", TermSlug: "guides"}},
		Filters:         []FilterPredicate{{Field: "status", Op: "eq", Value: "published"}},
		Limit:           10,
	})
	if err != nil {
		t.Fatalf("CompileSQLite: %v", err)
	}

	rows, err := db.Query(compiled.SQL, compiled.Args...)
	if err != nil {
		t.Fatalf("db.Query failed: %v\nSQL: %s", err, compiled.SQL)
	}
	defer rows.Close()

	var count int
	for rows.Next() {
		count++
	}
	if count != 1 {
		t.Fatalf("expected 1 deduplicated published guide entry, got %d", count)
	}
}
