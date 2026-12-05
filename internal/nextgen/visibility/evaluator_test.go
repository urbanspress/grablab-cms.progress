// What this file does: Tests server-side Conditional Visibility evaluation, int64 numeric predicates, DOM suppression, and zero-div/zero-inline-style invariants.
// What happens if deleted: Conditional Visibility suppression and DOM purity cannot be verified in Go unit tests.

package visibility

import (
	"strings"
	"testing"

	"github.com/urbanspress/grablab-cms/internal/nextgen/queryloop"
)

func TestEvaluateAuthRoleEntryAndInt64Rules(t *testing.T) {
	rules := &Ruleset{
		Mode: "all",
		Rules: []Rule{
			{Subject: "auth.is_authenticated", Op: "eq", Value: true},
			{Subject: "user.role", Op: "in", Value: []string{"admin", "editor"}},
			{Subject: "entry.price_cents", Op: "gte", Value: "1500"},
			{Subject: "query.count", Op: "gt", Value: int64(0)},
		},
	}

	adminCtx := Context{
		IsAuthenticated: true,
		UserID:          1,
		UserRole:        "admin",
		EntryFields:     map[string]any{"price_cents": int64(2500)},
		QueryCount:      3,
	}
	ok, err := Evaluate(rules, adminCtx)
	if err != nil || !ok {
		t.Fatalf("expected adminCtx visible=true, got ok=%v err=%v", ok, err)
	}

	viewerCtx := adminCtx
	viewerCtx.UserRole = "viewer"
	ok, err = Evaluate(rules, viewerCtx)
	if err != nil || ok {
		t.Fatalf("expected viewerCtx visible=false, got ok=%v err=%v", ok, err)
	}

	lowPriceCtx := adminCtx
	lowPriceCtx.EntryFields = map[string]any{"price_cents": int64(999)}
	ok, err = Evaluate(rules, lowPriceCtx)
	if err != nil || ok {
		t.Fatalf("expected lowPriceCtx visible=false, got ok=%v err=%v", ok, err)
	}
}

func TestServerSideSuppressionZeroDOMLeakAndPurity(t *testing.T) {
	tree := SemanticNode{
		Element: "Section",
		Props:   map[string]any{"class": "cms-wrapper"},
		Children: []SemanticNode{
			{
				Element: "Heading",
				Props:   map[string]any{"level": 2, "text": "Public Heading"},
			},
			{
				Element: "Section",
				Props:   map[string]any{"class": "cms-vip-panel", "text": "VIP Secret Pricing"},
				VisibilityRules: &Ruleset{
					Mode: "all",
					Rules: []Rule{
						{Subject: "auth.is_authenticated", Op: "eq", Value: true},
						{Subject: "user.role", Op: "eq", Value: "admin"},
					},
				},
			},
		},
	}

	guestHTML, suppressed, err := FilterAndRenderHTML(tree, Context{IsAuthenticated: false, UserRole: "guest"})
	if err != nil {
		t.Fatalf("FilterAndRenderHTML failed: %v", err)
	}
	if suppressed != 1 {
		t.Fatalf("expected 1 suppressed block, got %d", suppressed)
	}
	if strings.Contains(guestHTML, "VIP Secret Pricing") || strings.Contains(guestHTML, "cms-vip-panel") {
		t.Fatalf("hidden block leaked into guest DOM: %s", guestHTML)
	}
	if strings.Contains(strings.ToLower(guestHTML), "display:none") || strings.Contains(strings.ToLower(guestHTML), "display: none") || strings.Contains(strings.ToLower(guestHTML), "style=") {
		t.Fatalf("inline style / display:none leaked into HTML: %s", guestHTML)
	}
	if strings.Contains(strings.ToLower(guestHTML), "<div") {
		t.Fatalf("div tag leaked into HTML: %s", guestHTML)
	}

	adminHTML, suppressedAdmin, err := FilterAndRenderHTML(tree, Context{IsAuthenticated: true, UserRole: "admin"})
	if err != nil {
		t.Fatalf("FilterAndRenderHTML admin failed: %v", err)
	}
	if suppressedAdmin != 0 || !strings.Contains(adminHTML, "VIP Secret Pricing") {
		t.Fatalf("expected VIP block rendered for admin, got suppressed=%d html=%s", suppressedAdmin, adminHTML)
	}
}

func TestRejectsDivInlineStyleAndBadRules(t *testing.T) {
	_, _, err := FilterAndRenderHTML(SemanticNode{Element: "Section", Tag: "div"}, Context{})
	if !queryloop.IsValidationError(err) {
		t.Fatalf("expected ValidationError for <div> tag, got %v", err)
	}

	_, _, err = FilterAndRenderHTML(SemanticNode{
		Element: "Section",
		Props:   map[string]any{"style": "display:none"},
	}, Context{})
	if !queryloop.IsValidationError(err) {
		t.Fatalf("expected ValidationError for inline style prop, got %v", err)
	}

	_, err = Evaluate(&Ruleset{
		Mode:  "all",
		Rules: []Rule{{Subject: "db.password", Op: "eq", Value: "1"}},
	}, Context{})
	if !queryloop.IsValidationError(err) {
		t.Fatalf("expected ValidationError for un-allowlisted visibility subject, got %v", err)
	}
}
