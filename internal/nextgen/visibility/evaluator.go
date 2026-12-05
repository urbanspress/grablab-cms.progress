// What this file does: Evaluates server-side Conditional Visibility rules and strips hidden nodes before HTML serialization so zero hidden DOM leaks occur.
// What happens if deleted: Conditional Visibility predicates cannot be evaluated or tested in the Go layer.

package visibility

import (
	"fmt"
	"html"
	"net/url"
	"regexp"
	"strconv"
	"strings"

	"github.com/urbanspress/grablab-cms/internal/nextgen/queryloop"
)

const (
	MaxRules = 12
	MaxDepth = 24
)

var customFieldKeyRe = regexp.MustCompile(`^[a-z_][a-z0-9_]{0,62}$`)

// Rule represents one declarative conditional visibility predicate.
type Rule struct {
	Subject string `json:"subject"`
	Op      string `json:"op"`
	Value   any    `json:"value,omitempty"`
}

// Ruleset defines AND ("all") or OR ("any") visibility logic for a node.
type Ruleset struct {
	Mode  string `json:"mode"`
	Rules []Rule `json:"rules"`
}

// Context holds server-side request, user, route, entry, and query state.
type Context struct {
	IsAuthenticated bool
	UserID          int64
	UserRole        string
	RouteSlug       string
	RouteType       string
	RoutePath       string
	EntryStatus     string
	EntrySlug       string
	EntryType       string
	EntryAuthorID   int64
	EntryFields     map[string]any
	QueryCount      int64
	TimeUTCMs       int64
}

// SemanticNode models a pure semantic HTML5 / Grex JS node tree (zero <div>, zero inline style="").
type SemanticNode struct {
	Element         string            `json:"element"`
	Tag             string            `json:"tag,omitempty"`
	Props           map[string]any    `json:"props,omitempty"`
	Attrs           map[string]string `json:"attrs,omitempty"`
	VisibilityRules *Ruleset          `json:"visibility_rules,omitempty"`
	Children        []SemanticNode    `json:"children,omitempty"`
}

var allowedOps = map[string]bool{
	"eq":         true,
	"neq":        true,
	"in":         true,
	"not_in":     true,
	"gt":         true,
	"gte":        true,
	"lt":         true,
	"lte":        true,
	"contains":   true,
	"exists":     true,
	"not_exists": true,
}

var allowedTags = map[string]bool{
	"section": true, "article": true, "header": true, "footer": true,
	"nav": true, "main": true, "aside": true, "figure": true,
	"figcaption": true, "details": true, "summary": true, "dialog": true,
	"h1": true, "h2": true, "h3": true, "h4": true, "h5": true, "h6": true,
	"p": true, "span": true, "a": true, "button": true, "ul": true, "ol": true,
	"li": true, "img": true, "form": true, "label": true, "input": true,
}

// IsSafeURL rejects javascript:, vbscript:, and data: URIs while permitting relative or http(s) URLs.
func IsSafeURL(raw string) bool {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return false
	}
	if strings.HasPrefix(trimmed, "/") && !strings.HasPrefix(trimmed, "//") {
		return true
	}
	u, err := url.Parse(trimmed)
	if err != nil {
		return false
	}
	scheme := strings.ToLower(u.Scheme)
	return scheme == "http" || scheme == "https" || scheme == "mailto"
}

func resolveSubject(subject string, ctx Context) (val any, kind string, found bool, err error) {
	switch subject {
	case "auth.is_authenticated", "auth.signed_in":
		return ctx.IsAuthenticated, "bool", true, nil
	case "user.role", "auth.role":
		role := strings.TrimSpace(strings.ToLower(ctx.UserRole))
		if role == "" {
			role = "guest"
		}
		return role, "text", true, nil
	case "user.id":
		return ctx.UserID, "int64", ctx.UserID > 0, nil
	case "route.slug":
		return ctx.RouteSlug, "text", ctx.RouteSlug != "", nil
	case "route.type":
		return ctx.RouteType, "text", ctx.RouteType != "", nil
	case "route.path":
		return ctx.RoutePath, "text", ctx.RoutePath != "", nil
	case "entry.status":
		return ctx.EntryStatus, "text", ctx.EntryStatus != "", nil
	case "entry.slug":
		return ctx.EntrySlug, "text", ctx.EntrySlug != "", nil
	case "entry.content_type":
		return ctx.EntryType, "text", ctx.EntryType != "", nil
	case "entry.author_id":
		return ctx.EntryAuthorID, "int64", ctx.EntryAuthorID > 0, nil
	case "query.count", "query.total_count":
		return ctx.QueryCount, "int64", true, nil
	case "time.utc_ms":
		return ctx.TimeUTCMs, "int64", ctx.TimeUTCMs > 0, nil
	default:
		var fieldKey string
		switch {
		case strings.HasPrefix(subject, "entry.custom_fields."):
			fieldKey = strings.TrimPrefix(subject, "entry.custom_fields.")
		case strings.HasPrefix(subject, "entry.custom_field."):
			fieldKey = strings.TrimPrefix(subject, "entry.custom_field.")
		case strings.HasPrefix(subject, "entry."):
			fieldKey = strings.TrimPrefix(subject, "entry.")
		default:
			return nil, "", false, &queryloop.ValidationError{Field: "visibility_rules.subject", Message: fmt.Sprintf("un-allowlisted visibility subject %q", subject)}
		}
		if !customFieldKeyRe.MatchString(fieldKey) {
			return nil, "", false, &queryloop.ValidationError{Field: "visibility_rules.subject", Message: fmt.Sprintf("invalid entry field key %q", fieldKey)}
		}
		if ctx.EntryFields == nil {
			return "", "text", false, nil
		}
		raw, ok := ctx.EntryFields[fieldKey]
		if !ok || raw == nil {
			return "", "text", false, nil
		}
		if _, isNum := raw.(int64); isNum {
			return raw, "int64", true, nil
		}
		if _, isInt := raw.(int); isInt {
			return raw, "int64", true, nil
		}
		return fmt.Sprint(raw), "text", fmt.Sprint(raw) != "", nil
	}
}

func parseBool(v any) (bool, error) {
	switch b := v.(type) {
	case bool:
		return b, nil
	case int64:
		return b != 0, nil
	case int:
		return b != 0, nil
	case string:
		s := strings.ToLower(strings.TrimSpace(b))
		if s == "true" || s == "1" || s == "yes" {
			return true, nil
		}
		if s == "false" || s == "0" || s == "no" {
			return false, nil
		}
	}
	return false, &queryloop.ValidationError{Field: "visibility_rules.value", Message: "expected boolean value"}
}

func evaluateRule(r Rule, ctx Context) (bool, error) {
	op := strings.ToLower(strings.TrimSpace(r.Op))
	if !allowedOps[op] {
		return false, &queryloop.ValidationError{Field: "visibility_rules.op", Message: fmt.Sprintf("un-allowlisted visibility operator %q", r.Op)}
	}
	actual, kind, found, err := resolveSubject(strings.TrimSpace(r.Subject), ctx)
	if err != nil {
		return false, err
	}

	switch op {
	case "exists":
		return found, nil
	case "not_exists":
		return !found, nil
	}

	if kind == "bool" {
		ab := actual.(bool)
		eb, err := parseBool(r.Value)
		if err != nil {
			return false, err
		}
		if op == "eq" {
			return ab == eb, nil
		}
		if op == "neq" {
			return ab != eb, nil
		}
		return false, &queryloop.ValidationError{Field: "visibility_rules.op", Message: "boolean subject supports only eq/neq"}
	}

	isNumericCmp := op == "gt" || op == "gte" || op == "lt" || op == "lte"
	if kind == "int64" || isNumericCmp {
		if !found && !isNumericCmp && op == "neq" {
			return true, nil
		}
		if !found {
			return false, nil
		}
		av, err := queryloop.ParseExactInt64(actual, "visibility_rules.actual")
		if err != nil {
			return false, nil
		}
		if op == "in" || op == "not_in" {
			matched, err := matchInt64List(av, r.Value)
			if err != nil {
				return false, err
			}
			if op == "in" {
				return matched, nil
			}
			return !matched, nil
		}
		ev, err := queryloop.ParseExactInt64(r.Value, "visibility_rules.value")
		if err != nil {
			return false, err
		}
		switch op {
		case "eq":
			return av == ev, nil
		case "neq":
			return av != ev, nil
		case "gt":
			return av > ev, nil
		case "gte":
			return av >= ev, nil
		case "lt":
			return av < ev, nil
		case "lte":
			return av <= ev, nil
		}
	}

	as := fmt.Sprint(actual)
	if !found {
		as = ""
	}
	switch op {
	case "eq":
		return as == fmt.Sprint(r.Value), nil
	case "neq":
		return as != fmt.Sprint(r.Value), nil
	case "contains":
		return strings.Contains(strings.ToLower(as), strings.ToLower(fmt.Sprint(r.Value))), nil
	case "in", "not_in":
		list, err := toStringSlice(r.Value)
		if err != nil {
			return false, err
		}
		matched := false
		for _, item := range list {
			if as == item {
				matched = true
				break
			}
		}
		if op == "in" {
			return matched, nil
		}
		return !matched, nil
	default:
		return false, &queryloop.ValidationError{Field: "visibility_rules.op", Message: "unsupported operator"}
	}
}

func matchInt64List(actual int64, raw any) (bool, error) {
	items, ok := raw.([]any)
	if !ok {
		if typed, ok2 := raw.([]int64); ok2 {
			for _, n := range typed {
				if actual == n {
					return true, nil
				}
			}
			return false, nil
		}
		if typedS, ok3 := raw.([]string); ok3 {
			for _, s := range typedS {
				n, err := queryloop.ParseExactInt64(s, "visibility_rules.value")
				if err != nil {
					return false, err
				}
				if actual == n {
					return true, nil
				}
			}
			return false, nil
		}
		return false, &queryloop.ValidationError{Field: "visibility_rules.value", Message: "in/not_in requires a list"}
	}
	for _, it := range items {
		n, err := queryloop.ParseExactInt64(it, "visibility_rules.value")
		if err != nil {
			return false, err
		}
		if actual == n {
			return true, nil
		}
	}
	return false, nil
}

func toStringSlice(raw any) ([]string, error) {
	switch v := raw.(type) {
	case []string:
		return v, nil
	case []any:
		out := make([]string, 0, len(v))
		for _, item := range v {
			out = append(out, fmt.Sprint(item))
		}
		return out, nil
	default:
		return nil, &queryloop.ValidationError{Field: "visibility_rules.value", Message: "in/not_in requires an array"}
	}
}

// Evaluate computes whether a block should be emitted into the rendered HTML DOM.
func Evaluate(rs *Ruleset, ctx Context) (bool, error) {
	if rs == nil || len(rs.Rules) == 0 {
		return true, nil
	}
	if len(rs.Rules) > MaxRules {
		return false, &queryloop.ValidationError{Field: "visibility_rules.rules", Message: fmt.Sprintf("maximum %d visibility rules allowed", MaxRules)}
	}
	mode := strings.ToLower(strings.TrimSpace(rs.Mode))
	if mode == "" {
		mode = "all"
	}
	if mode != "all" && mode != "any" {
		return false, &queryloop.ValidationError{Field: "visibility_rules.mode", Message: "mode must be 'all' or 'any'"}
	}

	for _, rule := range rs.Rules {
		ok, err := evaluateRule(rule, ctx)
		if err != nil {
			return false, err
		}
		if mode == "all" && !ok {
			return false, nil
		}
		if mode == "any" && ok {
			return true, nil
		}
	}
	return mode == "all", nil
}

// FilterAndRenderHTML validates pure semantic HTML5 purity (zero <div>, zero inline style="")
// and renders only visible nodes server-side (suppressed nodes produce zero HTML bytes).
func FilterAndRenderHTML(node SemanticNode, ctx Context) (string, int, error) {
	return renderWalk(node, ctx, 0)
}

func resolveTag(node SemanticNode) (string, error) {
	if node.Tag != "" {
		t := strings.ToLower(strings.TrimSpace(node.Tag))
		if t == "div" {
			return "", &queryloop.ValidationError{Field: "tag", Message: "wrapper <div> tags are strictly forbidden (divCount === 0)"}
		}
		if !allowedTags[t] {
			return "", &queryloop.ValidationError{Field: "tag", Message: fmt.Sprintf("disallowed HTML tag %q", t)}
		}
		return t, nil
	}
	switch node.Element {
	case "Fragment":
		return "", nil
	case "Section", "Container", "Stack", "Grid", "ForEach":
		return "section", nil
	case "Card":
		return "article", nil
	case "Nav":
		return "nav", nil
	case "Heading":
		lvl := "2"
		if node.Props != nil {
			if rawLvl, ok := node.Props["level"]; ok {
				if n, err := strconv.Atoi(fmt.Sprint(rawLvl)); err == nil && n >= 1 && n <= 6 {
					lvl = strconv.Itoa(n)
				}
			}
		}
		return "h" + lvl, nil
	case "Text", "RichText":
		return "p", nil
	case "Link":
		return "a", nil
	case "Button":
		return "button", nil
	case "Image":
		return "img", nil
	default:
		return "section", nil
	}
}

func renderWalk(node SemanticNode, ctx Context, depth int) (string, int, error) {
	if depth > MaxDepth {
		return "", 0, &queryloop.ValidationError{Field: "tree", Message: "node nesting exceeds max depth (24)"}
	}
	tag, err := resolveTag(node)
	if err != nil {
		return "", 0, err
	}
	if node.Attrs != nil {
		for k := range node.Attrs {
			kl := strings.ToLower(strings.TrimSpace(k))
			if kl == "style" || strings.HasPrefix(kl, "on") {
				return "", 0, &queryloop.ValidationError{Field: "attrs", Message: fmt.Sprintf("forbidden attribute %q (inline styles and event handlers are banned)", k)}
			}
		}
	}
	if node.Props != nil {
		if _, hasStyle := node.Props["style"]; hasStyle {
			return "", 0, &queryloop.ValidationError{Field: "props.style", Message: "inline style attributes are strictly forbidden"}
		}
	}

	visible, err := Evaluate(node.VisibilityRules, ctx)
	if err != nil {
		return "", 0, err
	}
	if !visible {
		return "", 1, nil
	}

	var inner strings.Builder
	suppressed := 0
	if node.Props != nil {
		if txt, ok := node.Props["text"]; ok && txt != nil {
			inner.WriteString(html.EscapeString(fmt.Sprint(txt)))
		}
	}
	for _, ch := range node.Children {
		chHTML, chSup, err := renderWalk(ch, ctx, depth+1)
		if err != nil {
			return "", 0, err
		}
		inner.WriteString(chHTML)
		suppressed += chSup
	}

	if tag == "" {
		return inner.String(), suppressed, nil
	}

	var attrs strings.Builder
	if node.Props != nil {
		if cls, ok := node.Props["class"]; ok && cls != nil && fmt.Sprint(cls) != "" {
			attrs.WriteString(` class="`)
			attrs.WriteString(html.EscapeString(fmt.Sprint(cls)))
			attrs.WriteByte('"')
		}
		if href, ok := node.Props["href"]; ok && href != nil {
			hs := fmt.Sprint(href)
			if !IsSafeURL(hs) {
				return "", 0, &queryloop.ValidationError{Field: "props.href", Message: "unsafe URL scheme"}
			}
			attrs.WriteString(` href="`)
			attrs.WriteString(html.EscapeString(hs))
			attrs.WriteByte('"')
		}
		if src, ok := node.Props["src"]; ok && src != nil {
			ss := fmt.Sprint(src)
			if !IsSafeURL(ss) {
				return "", 0, &queryloop.ValidationError{Field: "props.src", Message: "unsafe URL scheme"}
			}
			attrs.WriteString(` src="`)
			attrs.WriteString(html.EscapeString(ss))
			attrs.WriteByte('"')
		}
		if alt, ok := node.Props["alt"]; ok && alt != nil {
			attrs.WriteString(` alt="`)
			attrs.WriteString(html.EscapeString(fmt.Sprint(alt)))
			attrs.WriteByte('"')
		}
	}

	if tag == "img" {
		return fmt.Sprintf("<img%s>", attrs.String()), suppressed, nil
	}
	return fmt.Sprintf("<%s%s>%s</%s>", tag, attrs.String(), inner.String(), tag), suppressed, nil
}
