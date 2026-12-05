// What this file does: Compiles declarative Visual Query Loop descriptors into strictly parameterized $1..$N PostgreSQL 18 (pgx/v5) SQL queries with allowlisted identifiers and exact int64 validation.
// What happens if deleted: Visual Query Loops cannot be compiled safely or validated against SQL injection in the Go layer.

package queryloop

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

const (
	MaxFilters   = 16
	MaxSorts     = 4
	MaxInValues  = 32
	MinLimit     = int64(1)
	MaxLimit     = int64(100)
	MaxOffset    = int64(10000)
	MinTimeoutMS = int64(100)
	MaxTimeoutMS = int64(5000)
	MaxLoopDepth = int64(3)
)

var (
	identRe = regexp.MustCompile(`^[a-z_][a-z0-9_]{0,62}$`)
	slugRe  = regexp.MustCompile(`^[a-z0-9_-]{1,80}$`)
)

// ValidationError marks a rejected query descriptor (HTTP 422).
type ValidationError struct {
	Field   string
	Message string
}

func (e *ValidationError) Error() string {
	if e.Field == "" {
		return e.Message
	}
	return fmt.Sprintf("%s: %s", e.Field, e.Message)
}

// IsValidationError reports whether err is a 422 validation failure.
func IsValidationError(err error) bool {
	var ve *ValidationError
	return errors.As(err, &ve)
}

// FieldKind defines the strict SQL/wire type for an allowlisted column.
type FieldKind string

const (
	KindText  FieldKind = "text"
	KindInt64 FieldKind = "int64"
)

// FieldSpec maps an external descriptor field name to a qualified SQL column.
type FieldSpec struct {
	Column   string
	Kind     FieldKind
	Sortable bool
}

// TableSpec defines the allowlisted queryable table contract.
type TableSpec struct {
	Table           string
	Alias           string
	FromClause      string
	SelectColumns   string
	EntryIDExpr     string
	HasContentType  bool
	DefaultSort     string
	Fields          map[string]FieldSpec
}

// FilterPredicate represents one declarative filter clause.
type FilterPredicate struct {
	Field string `json:"field"`
	Op    string `json:"op"`
	Value any    `json:"value,omitempty"`
}

// TaxonomyTermFilter compiles to a PostgreSQL 18 WHERE EXISTS subquery.
type TaxonomyTermFilter struct {
	Taxonomy string `json:"taxonomy"`
	TermSlug string `json:"term_slug"`
}

// SortSpec represents one allowlisted ORDER BY clause.
type SortSpec struct {
	Field string `json:"field"`
	Dir   string `json:"dir"`
}

// QueryDescriptor is the declarative JSON input accepted by Visual Query Loops.
type QueryDescriptor struct {
	SourceTable        string               `json:"source_table"`
	ContentTypeSlug    string               `json:"content_type_slug,omitempty"`
	TaxonomyTerms      []TaxonomyTermFilter `json:"taxonomy_terms,omitempty"`
	Filters            []FilterPredicate    `json:"filters,omitempty"`
	Sort               []SortSpec           `json:"sort,omitempty"`
	Limit              int64                `json:"limit,omitempty"`
	Offset             int64                `json:"offset,omitempty"`
	StatementTimeoutMS int64                `json:"statement_timeout_ms,omitempty"`
	LoopDepth          int64                `json:"loop_depth,omitempty"`
}

// CompiledQuery holds strictly parameterized SQL ($1..$N) and typed arguments.
type CompiledQuery struct {
	SourceTable        string
	SQL                string
	CountSQL           string
	Args               []any
	CountArgs          []any
	DescriptorSHA256   string
	Limit              int64
	Offset             int64
	StatementTimeoutMS int64
}

// PgxQuerier abstracts pgxpool.Pool, pgx.Conn, or pgx.Tx for execution.
type PgxQuerier interface {
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
}

var allowedOperators = map[string]bool{
	"eq":       true,
	"neq":      true,
	"gt":       true,
	"gte":      true,
	"lt":       true,
	"lte":      true,
	"in":       true,
	"contains": true,
	"is_null":  true,
	"not_null": true,
}

var allowedTables = map[string]TableSpec{
	"entries": {
		Table:          "entries",
		Alias:          "e",
		FromClause:     "entries e JOIN content_types ct ON ct.id = e.content_type_id",
		SelectColumns:  "e.id, e.content_type_id, ct.slug AS content_type_slug, e.slug, e.full_path, e.title, e.status, e.author_id, e.published_at, e.created_at, e.updated_at",
		EntryIDExpr:    "e.id",
		HasContentType: true,
		DefaultSort:    "published_at",
		Fields: map[string]FieldSpec{
			"id":                {Column: "e.id", Kind: KindInt64, Sortable: true},
			"content_type_id":   {Column: "e.content_type_id", Kind: KindInt64, Sortable: true},
			"content_type_slug": {Column: "ct.slug", Kind: KindText, Sortable: true},
			"slug":              {Column: "e.slug", Kind: KindText, Sortable: true},
			"full_path":         {Column: "e.full_path", Kind: KindText, Sortable: true},
			"title":             {Column: "e.title", Kind: KindText, Sortable: true},
			"status":            {Column: "e.status", Kind: KindText, Sortable: true},
			"author_id":         {Column: "e.author_id", Kind: KindInt64, Sortable: true},
			"published_at":      {Column: "e.published_at", Kind: KindText, Sortable: true},
			"created_at":        {Column: "e.created_at", Kind: KindText, Sortable: true},
			"updated_at":        {Column: "e.updated_at", Kind: KindText, Sortable: true},
		},
	},
	"products": {
		Table:          "products",
		Alias:          "p",
		FromClause:     "products p JOIN entries e ON e.id = p.entry_id JOIN content_types ct ON ct.id = e.content_type_id",
		SelectColumns:  "p.id, p.entry_id, p.sku, p.kind, p.price_cents, p.compare_at_cents, p.currency, p.stock_qty, p.weight_g, p.tax_class, p.active, e.slug, e.full_path, e.title, e.status",
		EntryIDExpr:    "p.entry_id",
		HasContentType: true,
		DefaultSort:    "id",
		Fields: map[string]FieldSpec{
			"id":               {Column: "p.id", Kind: KindInt64, Sortable: true},
			"entry_id":         {Column: "p.entry_id", Kind: KindInt64, Sortable: true},
			"sku":              {Column: "p.sku", Kind: KindText, Sortable: true},
			"kind":             {Column: "p.kind", Kind: KindText, Sortable: true},
			"price_cents":      {Column: "p.price_cents", Kind: KindInt64, Sortable: true},
			"compare_at_cents": {Column: "p.compare_at_cents", Kind: KindInt64, Sortable: true},
			"currency":         {Column: "p.currency", Kind: KindText, Sortable: false},
			"stock_qty":        {Column: "p.stock_qty", Kind: KindInt64, Sortable: true},
			"weight_g":         {Column: "p.weight_g", Kind: KindInt64, Sortable: true},
			"tax_class":        {Column: "p.tax_class", Kind: KindText, Sortable: false},
			"active":           {Column: "p.active", Kind: KindInt64, Sortable: true},
			"status":           {Column: "e.status", Kind: KindText, Sortable: true},
			"title":            {Column: "e.title", Kind: KindText, Sortable: true},
			"slug":             {Column: "e.slug", Kind: KindText, Sortable: true},
			"created_at":       {Column: "p.created_at", Kind: KindText, Sortable: true},
			"updated_at":       {Column: "p.updated_at", Kind: KindText, Sortable: true},
		},
	},
	"orders": {
		Table:          "orders",
		Alias:          "o",
		FromClause:     "orders o",
		SelectColumns:  "o.id, o.number, o.customer_id, o.user_id, o.status, o.subtotal_cents, o.discount_cents, o.tax_cents, o.shipping_cents, o.total_cents, o.currency, o.created_at",
		EntryIDExpr:    "",
		HasContentType: false,
		DefaultSort:    "id",
		Fields: map[string]FieldSpec{
			"id":             {Column: "o.id", Kind: KindInt64, Sortable: true},
			"number":         {Column: "o.number", Kind: KindText, Sortable: true},
			"customer_id":    {Column: "o.customer_id", Kind: KindInt64, Sortable: true},
			"user_id":        {Column: "o.user_id", Kind: KindInt64, Sortable: true},
			"status":         {Column: "o.status", Kind: KindText, Sortable: true},
			"subtotal_cents": {Column: "o.subtotal_cents", Kind: KindInt64, Sortable: true},
			"total_cents":    {Column: "o.total_cents", Kind: KindInt64, Sortable: true},
			"currency":       {Column: "o.currency", Kind: KindText, Sortable: false},
			"needs_review":   {Column: "o.needs_review", Kind: KindInt64, Sortable: true},
			"created_at":     {Column: "o.created_at", Kind: KindText, Sortable: true},
		},
	},
	"authors": {
		Table:          "authors",
		Alias:          "a",
		FromClause:     "authors a JOIN entries e ON e.id = a.entry_id JOIN content_types ct ON ct.id = e.content_type_id",
		SelectColumns:  "a.id, a.entry_id, a.pen_name, a.active, e.slug, e.full_path, e.title, e.status, a.created_at, a.updated_at",
		EntryIDExpr:    "a.entry_id",
		HasContentType: true,
		DefaultSort:    "id",
		Fields: map[string]FieldSpec{
			"id":         {Column: "a.id", Kind: KindInt64, Sortable: true},
			"entry_id":   {Column: "a.entry_id", Kind: KindInt64, Sortable: true},
			"pen_name":   {Column: "a.pen_name", Kind: KindText, Sortable: true},
			"active":     {Column: "a.active", Kind: KindInt64, Sortable: true},
			"status":     {Column: "e.status", Kind: KindText, Sortable: true},
			"slug":       {Column: "e.slug", Kind: KindText, Sortable: true},
			"created_at": {Column: "a.created_at", Kind: KindText, Sortable: true},
		},
	},
	"series": {
		Table:          "series",
		Alias:          "sr",
		FromClause:     "series sr JOIN entries e ON e.id = sr.entry_id JOIN content_types ct ON ct.id = e.content_type_id",
		SelectColumns:  "sr.id, sr.entry_id, sr.author_id, sr.genre_slug, sr.reading_order_mode, sr.total_planned_books, sr.active, e.slug, e.full_path, e.title, e.status",
		EntryIDExpr:    "sr.entry_id",
		HasContentType: true,
		DefaultSort:    "id",
		Fields: map[string]FieldSpec{
			"id":                  {Column: "sr.id", Kind: KindInt64, Sortable: true},
			"author_id":           {Column: "sr.author_id", Kind: KindInt64, Sortable: true},
			"genre_slug":          {Column: "sr.genre_slug", Kind: KindText, Sortable: true},
			"total_planned_books": {Column: "sr.total_planned_books", Kind: KindInt64, Sortable: true},
			"active":              {Column: "sr.active", Kind: KindInt64, Sortable: true},
			"status":              {Column: "e.status", Kind: KindText, Sortable: true},
			"title":               {Column: "e.title", Kind: KindText, Sortable: true},
			"created_at":          {Column: "sr.created_at", Kind: KindText, Sortable: true},
		},
	},
	"books": {
		Table:          "books",
		Alias:          "b",
		FromClause:     "books b JOIN entries e ON e.id = b.entry_id JOIN content_types ct ON ct.id = e.content_type_id",
		SelectColumns:  "b.id, b.entry_id, b.author_id, b.series_id, b.series_position, b.isbn_13, b.edition_format, b.page_count, b.word_count, b.genre_slug, b.list_price_cents, b.royalty_rate_bp, b.currency, b.active, e.slug, e.full_path, e.title, e.status",
		EntryIDExpr:    "b.entry_id",
		HasContentType: true,
		DefaultSort:    "id",
		Fields: map[string]FieldSpec{
			"id":               {Column: "b.id", Kind: KindInt64, Sortable: true},
			"author_id":        {Column: "b.author_id", Kind: KindInt64, Sortable: true},
			"series_id":        {Column: "b.series_id", Kind: KindInt64, Sortable: true},
			"series_position":  {Column: "b.series_position", Kind: KindInt64, Sortable: true},
			"isbn_13":          {Column: "b.isbn_13", Kind: KindText, Sortable: true},
			"edition_format":   {Column: "b.edition_format", Kind: KindText, Sortable: true},
			"page_count":       {Column: "b.page_count", Kind: KindInt64, Sortable: true},
			"word_count":       {Column: "b.word_count", Kind: KindInt64, Sortable: true},
			"genre_slug":       {Column: "b.genre_slug", Kind: KindText, Sortable: true},
			"list_price_cents": {Column: "b.list_price_cents", Kind: KindInt64, Sortable: true},
			"royalty_rate_bp":  {Column: "b.royalty_rate_bp", Kind: KindInt64, Sortable: true},
			"active":           {Column: "b.active", Kind: KindInt64, Sortable: true},
			"status":           {Column: "e.status", Kind: KindText, Sortable: true},
			"title":            {Column: "e.title", Kind: KindText, Sortable: true},
			"created_at":       {Column: "b.created_at", Kind: KindText, Sortable: true},
		},
	},
	"chapters": {
		Table:          "chapters",
		Alias:          "c",
		FromClause:     "chapters c JOIN entries e ON e.id = c.entry_id JOIN content_types ct ON ct.id = e.content_type_id",
		SelectColumns:  "c.id, c.entry_id, c.book_id, c.chapter_number, c.sort_order, c.is_sample, c.word_count, c.reading_minutes, c.readability_score, e.slug, e.full_path, e.title, e.status",
		EntryIDExpr:    "c.entry_id",
		HasContentType: true,
		DefaultSort:    "chapter_number",
		Fields: map[string]FieldSpec{
			"id":                {Column: "c.id", Kind: KindInt64, Sortable: true},
			"book_id":           {Column: "c.book_id", Kind: KindInt64, Sortable: true},
			"chapter_number":    {Column: "c.chapter_number", Kind: KindInt64, Sortable: true},
			"sort_order":        {Column: "c.sort_order", Kind: KindInt64, Sortable: true},
			"is_sample":         {Column: "c.is_sample", Kind: KindInt64, Sortable: true},
			"word_count":        {Column: "c.word_count", Kind: KindInt64, Sortable: true},
			"reading_minutes":   {Column: "c.reading_minutes", Kind: KindInt64, Sortable: true},
			"readability_score": {Column: "c.readability_score", Kind: KindInt64, Sortable: true},
			"status":            {Column: "e.status", Kind: KindText, Sortable: true},
			"title":             {Column: "e.title", Kind: KindText, Sortable: true},
		},
	},
}

// ParseExactInt64 parses an exact int64 from integer, json.Number, or base-10 wire string, rejecting floats.
func ParseExactInt64(v any, field string) (int64, error) {
	switch val := v.(type) {
	case int64:
		return val, nil
	case int:
		return int64(val), nil
	case json.Number:
		s := strings.TrimSpace(val.String())
		return parseStrictInt64String(s, field)
	case string:
		return parseStrictInt64String(strings.TrimSpace(val), field)
	case float64:
		if val != float64(int64(val)) {
			return 0, &ValidationError{Field: field, Message: "floating-point values are forbidden; use exact int64 or base-10 string"}
		}
		return int64(val), nil
	default:
		return 0, &ValidationError{Field: field, Message: "expected exact int64 or base-10 integer wire string"}
	}
}

func parseStrictInt64String(s, field string) (int64, error) {
	if s == "" || strings.ContainsAny(s, ".eE") {
		return 0, &ValidationError{Field: field, Message: "floating-point or exponential notation is forbidden for int64 field"}
	}
	parsed, err := strconv.ParseInt(s, 10, 64)
	if err != nil {
		return 0, &ValidationError{Field: field, Message: "invalid int64 base-10 wire value"}
	}
	return parsed, nil
}

// FormatCentsWire formats int64 USD minor units into an exact ADR-025c base-10 string.
func FormatCentsWire(cents int64) string {
	neg := cents < 0
	abs := cents
	if neg {
		abs = -abs
	}
	dollars := abs / 100
	rem := abs % 100
	if neg {
		return fmt.Sprintf("-%d.%02d", dollars, rem)
	}
	return fmt.Sprintf("%d.%02d", dollars, rem)
}

func parseScalarArg(kind FieldKind, v any, field string) (any, error) {
	if kind == KindInt64 {
		return ParseExactInt64(v, field)
	}
	s, ok := v.(string)
	if !ok {
		return nil, &ValidationError{Field: field, Message: "expected text string value"}
	}
	if len(s) > 512 || strings.IndexByte(s, 0) >= 0 {
		return nil, &ValidationError{Field: field, Message: "text value exceeds 512 bytes or contains NUL byte"}
	}
	return s, nil
}

func escapeLikePattern(raw string) string {
	r := strings.ReplaceAll(raw, `\`, `\\`)
	r = strings.ReplaceAll(r, `%`, `\%`)
	r = strings.ReplaceAll(r, `_`, `\_`)
	return "%" + r + "%"
}

// CompilePostgres compiles a declarative QueryDescriptor into strictly parameterized $1..$N PostgreSQL 18 SQL.
func CompilePostgres(desc QueryDescriptor) (CompiledQuery, error) {
	return compileForDialect(desc, "postgres")
}

// CompileSQLite compiles a declarative QueryDescriptor into strictly parameterized ?1..?N SQLite SQL for parity tests.
func CompileSQLite(desc QueryDescriptor) (CompiledQuery, error) {
	return compileForDialect(desc, "sqlite")
}

func compileForDialect(desc QueryDescriptor, dialect string) (CompiledQuery, error) {
	tableName := strings.TrimSpace(desc.SourceTable)
	if !identRe.MatchString(tableName) {
		return CompiledQuery{}, &ValidationError{Field: "source_table", Message: "invalid or un-allowlisted source_table identifier"}
	}
	spec, ok := allowedTables[tableName]
	if !ok {
		return CompiledQuery{}, &ValidationError{Field: "source_table", Message: fmt.Sprintf("table %q is not in allowlist", tableName)}
	}

	if desc.LoopDepth < 0 || desc.LoopDepth > MaxLoopDepth {
		return CompiledQuery{}, &ValidationError{Field: "loop_depth", Message: fmt.Sprintf("loop_depth must be between 0 and %d", MaxLoopDepth)}
	}
	if len(desc.Filters) > MaxFilters {
		return CompiledQuery{}, &ValidationError{Field: "filters", Message: fmt.Sprintf("maximum %d filters allowed", MaxFilters)}
	}
	if len(desc.Sort) > MaxSorts {
		return CompiledQuery{}, &ValidationError{Field: "sort", Message: fmt.Sprintf("maximum %d sort fields allowed", MaxSorts)}
	}
	if len(desc.TaxonomyTerms) > MaxFilters {
		return CompiledQuery{}, &ValidationError{Field: "taxonomy_terms", Message: fmt.Sprintf("maximum %d taxonomy term filters allowed", MaxFilters)}
	}

	limit := desc.Limit
	if limit == 0 {
		limit = 20
	}
	if limit < MinLimit || limit > MaxLimit {
		return CompiledQuery{}, &ValidationError{Field: "limit", Message: fmt.Sprintf("limit must be between %d and %d", MinLimit, MaxLimit)}
	}
	offset := desc.Offset
	if offset < 0 || offset > MaxOffset {
		return CompiledQuery{}, &ValidationError{Field: "offset", Message: fmt.Sprintf("offset must be between 0 and %d", MaxOffset)}
	}
	timeoutMS := desc.StatementTimeoutMS
	if timeoutMS == 0 {
		timeoutMS = 2500
	}
	if timeoutMS < MinTimeoutMS || timeoutMS > MaxTimeoutMS {
		return CompiledQuery{}, &ValidationError{Field: "statement_timeout_ms", Message: fmt.Sprintf("statement_timeout_ms must be between %d and %d", MinTimeoutMS, MaxTimeoutMS)}
	}

	var args []any
	addParam := func(v any) string {
		args = append(args, v)
		idx := len(args)
		if dialect == "sqlite" {
			return fmt.Sprintf("?%d", idx)
		}
		return fmt.Sprintf("$%d", idx)
	}

	var where []string

	if ct := strings.TrimSpace(desc.ContentTypeSlug); ct != "" {
		if !spec.HasContentType {
			return CompiledQuery{}, &ValidationError{Field: "content_type_slug", Message: fmt.Sprintf("source_table %q does not support content_type_slug", tableName)}
		}
		if !slugRe.MatchString(ct) {
			return CompiledQuery{}, &ValidationError{Field: "content_type_slug", Message: "invalid content_type_slug"}
		}
		where = append(where, fmt.Sprintf("ct.slug = %s", addParam(ct)))
	}

	for i, tf := range desc.TaxonomyTerms {
		if spec.EntryIDExpr == "" {
			return CompiledQuery{}, &ValidationError{Field: "taxonomy_terms", Message: fmt.Sprintf("source_table %q does not support taxonomy_terms", tableName)}
		}
		tax := strings.TrimSpace(tf.Taxonomy)
		term := strings.TrimSpace(tf.TermSlug)
		if !slugRe.MatchString(tax) || !slugRe.MatchString(term) {
			return CompiledQuery{}, &ValidationError{Field: fmt.Sprintf("taxonomy_terms[%d]", i), Message: "invalid taxonomy or term_slug identifier"}
		}
		pTax := addParam(tax)
		pTerm := addParam(term)
		where = append(where, fmt.Sprintf(
			"EXISTS (SELECT 1 FROM entry_terms et INNER JOIN terms t ON t.id = et.term_id INNER JOIN taxonomies tx ON tx.id = t.taxonomy_id WHERE et.entry_id = %s AND tx.slug = %s AND t.slug = %s)",
			spec.EntryIDExpr, pTax, pTerm,
		))
	}

	for i, flt := range desc.Filters {
		fieldKey := strings.TrimSpace(flt.Field)
		if !identRe.MatchString(fieldKey) {
			return CompiledQuery{}, &ValidationError{Field: fmt.Sprintf("filters[%d].field", i), Message: "invalid or un-allowlisted field identifier"}
		}
		fspec, ok := spec.Fields[fieldKey]
		if !ok {
			return CompiledQuery{}, &ValidationError{Field: fmt.Sprintf("filters[%d].field", i), Message: fmt.Sprintf("field %q is not allowlisted for %q", fieldKey, tableName)}
		}
		op := strings.TrimSpace(strings.ToLower(flt.Op))
		if !allowedOperators[op] {
			return CompiledQuery{}, &ValidationError{Field: fmt.Sprintf("filters[%d].op", i), Message: fmt.Sprintf("operator %q is not allowlisted", flt.Op)}
		}

		switch op {
		case "is_null":
			where = append(where, fmt.Sprintf("%s IS NULL", fspec.Column))
		case "not_null":
			where = append(where, fmt.Sprintf("%s IS NOT NULL", fspec.Column))
		case "contains":
			if fspec.Kind != KindText {
				return CompiledQuery{}, &ValidationError{Field: fmt.Sprintf("filters[%d].op", i), Message: "contains operator is only supported on TEXT fields"}
			}
			rawVal, err := parseScalarArg(KindText, flt.Value, fmt.Sprintf("filters[%d].value", i))
			if err != nil {
				return CompiledQuery{}, err
			}
			p := addParam(escapeLikePattern(rawVal.(string)))
			if dialect == "sqlite" {
				where = append(where, fmt.Sprintf("LOWER(%s) LIKE LOWER(%s) ESCAPE '\\'", fspec.Column, p))
			} else {
				where = append(where, fmt.Sprintf("%s ILIKE %s ESCAPE '\\'", fspec.Column, p))
			}
		case "in":
			rawList, ok := flt.Value.([]any)
			if !ok {
				// Allow typed []string or []int64 when called directly from Go.
				switch typed := flt.Value.(type) {
				case []string:
					for _, s := range typed {
						rawList = append(rawList, s)
					}
					ok = true
				case []int64:
					for _, n := range typed {
						rawList = append(rawList, n)
					}
					ok = true
				}
			}
			if !ok || len(rawList) == 0 || len(rawList) > MaxInValues {
				return CompiledQuery{}, &ValidationError{Field: fmt.Sprintf("filters[%d].value", i), Message: fmt.Sprintf("in operator requires an array of 1..%d values", MaxInValues)}
			}
			placeholders := make([]string, 0, len(rawList))
			for j, elem := range rawList {
				val, err := parseScalarArg(fspec.Kind, elem, fmt.Sprintf("filters[%d].value[%d]", i, j))
				if err != nil {
					return CompiledQuery{}, err
				}
				placeholders = append(placeholders, addParam(val))
			}
			where = append(where, fmt.Sprintf("%s IN (%s)", fspec.Column, strings.Join(placeholders, ", ")))
		default:
			sqlOp := map[string]string{
				"eq":  "=",
				"neq": "<>",
				"gt":  ">",
				"gte": ">=",
				"lt":  "<",
				"lte": "<=",
			}[op]
			val, err := parseScalarArg(fspec.Kind, flt.Value, fmt.Sprintf("filters[%d].value", i))
			if err != nil {
				return CompiledQuery{}, err
			}
			where = append(where, fmt.Sprintf("%s %s %s", fspec.Column, sqlOp, addParam(val)))
		}
	}

	var orderClauses []string
	for i, s := range desc.Sort {
		fieldKey := strings.TrimSpace(s.Field)
		if !identRe.MatchString(fieldKey) {
			return CompiledQuery{}, &ValidationError{Field: fmt.Sprintf("sort[%d].field", i), Message: "invalid or un-allowlisted sort field"}
		}
		fspec, ok := spec.Fields[fieldKey]
		if !ok || !fspec.Sortable {
			return CompiledQuery{}, &ValidationError{Field: fmt.Sprintf("sort[%d].field", i), Message: fmt.Sprintf("field %q is not sortable on %q", fieldKey, tableName)}
		}
		dir := strings.ToUpper(strings.TrimSpace(s.Dir))
		if dir == "" {
			dir = "DESC"
		}
		if dir != "ASC" && dir != "DESC" {
			return CompiledQuery{}, &ValidationError{Field: fmt.Sprintf("sort[%d].dir", i), Message: fmt.Sprintf("invalid sort direction %q", s.Dir)}
		}
		orderClauses = append(orderClauses, fmt.Sprintf("%s %s", fspec.Column, dir))
	}
	if len(orderClauses) == 0 {
		defCol := spec.Fields[spec.DefaultSort].Column
		orderClauses = append(orderClauses, fmt.Sprintf("%s DESC", defCol))
	}
	orderClauses = append(orderClauses, fmt.Sprintf("%s.id DESC", spec.Alias))

	whereSQL := ""
	if len(where) > 0 {
		whereSQL = " WHERE " + strings.Join(where, " AND ")
	}

	countArgs := append([]any(nil), args...)
	countSQL := fmt.Sprintf("SELECT COUNT(*) AS total FROM %s%s", spec.FromClause, whereSQL)

	pLimit := addParam(limit)
	pOffset := addParam(offset)
	selectSQL := fmt.Sprintf(
		"SELECT %s FROM %s%s ORDER BY %s LIMIT %s OFFSET %s",
		spec.SelectColumns,
		spec.FromClause,
		whereSQL,
		strings.Join(orderClauses, ", "),
		pLimit,
		pOffset,
	)

	canonBytes, err := json.Marshal(desc)
	if err != nil {
		return CompiledQuery{}, err
	}
	sum := sha256.Sum256(canonBytes)

	return CompiledQuery{
		SourceTable:        tableName,
		SQL:                selectSQL,
		CountSQL:           countSQL,
		Args:               args,
		CountArgs:          countArgs,
		DescriptorSHA256:   hex.EncodeToString(sum[:]),
		Limit:              limit,
		Offset:             offset,
		StatementTimeoutMS: timeoutMS,
	}, nil
}

// ExecutePostgres compiles and runs a bounded read-only query loop using pgx/v5 parameterized $1..$N SQL.
func ExecutePostgres(ctx context.Context, querier PgxQuerier, desc QueryDescriptor) (CompiledQuery, []map[string]any, error) {
	compiled, err := CompilePostgres(desc)
	if err != nil {
		return CompiledQuery{}, nil, err
	}
	boundedCtx, cancel := context.WithTimeout(ctx, time.Duration(compiled.StatementTimeoutMS)*time.Millisecond)
	defer cancel()

	rows, err := querier.Query(boundedCtx, compiled.SQL, compiled.Args...)
	if err != nil {
		return compiled, nil, err
	}
	defer rows.Close()

	descs := rows.FieldDescriptions()
	var results []map[string]any
	for rows.Next() {
		vals, err := rows.Values()
		if err != nil {
			return compiled, nil, err
		}
		rowMap := make(map[string]any, len(descs))
		for idx, fd := range descs {
			rowMap[string(fd.Name)] = vals[idx]
		}
		results = append(results, rowMap)
	}
	if err := rows.Err(); err != nil {
		return compiled, nil, err
	}
	return compiled, results, nil
}
