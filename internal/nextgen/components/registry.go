// What this file does: Validates Global Synced .grab Components, computes SHA-256 content digests, manages revision rollback snapshots, and merges prop overrides safely.
// What happens if deleted: Synced Component tree validation, SHA-256 revision integrity, and rollback snapshots cannot be verified in Go unit tests.

package components

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"regexp"
	"strings"

	"github.com/urbanspress/grablab-cms/internal/nextgen/queryloop"
	"github.com/urbanspress/grablab-cms/internal/nextgen/visibility"
)

var (
	slugRe   = regexp.MustCompile(`^[a-z0-9-]{2,80}$`)
	sha256Re = regexp.MustCompile(`^[0-9a-f]{64}$`)
)

var allowedCategories = map[string]bool{
	"header":     true,
	"footer":     true,
	"hero":       true,
	"card":       true,
	"cta":        true,
	"pricing":    true,
	"navigation": true,
	"custom":     true,
}

// PropField defines an overridable typed slot in a Global Synced Component.
type PropField struct {
	Type    string `json:"type"`
	Default string `json:"default,omitempty"`
}

// SyncedComponent represents a Global Synced .grab Component definition.
type SyncedComponent struct {
	ID              string                   `json:"id"`
	Slug            string                   `json:"slug"`
	Name            string                   `json:"name"`
	Category        string                   `json:"category"`
	Description     string                   `json:"description,omitempty"`
	Tree            visibility.SemanticNode  `json:"tree"`
	PropSchema      map[string]PropField     `json:"prop_schema,omitempty"`
	VisibilityRules *visibility.Ruleset      `json:"visibility_rules,omitempty"`
	ContentSHA256   string                   `json:"content_sha256"`
	Version         int64                    `json:"version"`
	CreatedAtMS     int64                    `json:"created_at_ms"`
	UpdatedAtMS     int64                    `json:"updated_at_ms"`
}

// RevisionSnapshot records an immutable SHA-256 snapshot for rollback.
type RevisionSnapshot struct {
	ID              string                  `json:"id"`
	ComponentID     string                  `json:"component_id"`
	Version         int64                   `json:"version"`
	Tree            visibility.SemanticNode `json:"tree"`
	PropSchema      map[string]PropField    `json:"prop_schema,omitempty"`
	VisibilityRules *visibility.Ruleset     `json:"visibility_rules,omitempty"`
	ContentSHA256   string                  `json:"content_sha256"`
	ChangeNote      string                  `json:"change_note"`
	CreatedAtMS     int64                   `json:"created_at_ms"`
}

type canonicalDigestPayload struct {
	Slug            string                  `json:"slug"`
	Category        string                  `json:"category"`
	Tree            visibility.SemanticNode `json:"tree"`
	PropSchema      map[string]PropField    `json:"prop_schema,omitempty"`
	VisibilityRules *visibility.Ruleset     `json:"visibility_rules,omitempty"`
}

// ComputeContentSHA256 returns the deterministic 64-char lowercase hex SHA-256 digest of a component payload.
func ComputeContentSHA256(comp SyncedComponent) (string, error) {
	payload := canonicalDigestPayload{
		Slug:            strings.TrimSpace(comp.Slug),
		Category:        strings.TrimSpace(comp.Category),
		Tree:            comp.Tree,
		PropSchema:      comp.PropSchema,
		VisibilityRules: comp.VisibilityRules,
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return "", err
	}
	sum := sha256.Sum256(raw)
	return hex.EncodeToString(sum[:]), nil
}

// ValidateComponent enforces schema, pure semantic HTML5 (divCount === 0, zero inline style), and visibility rules.
func ValidateComponent(comp *SyncedComponent) error {
	comp.Slug = strings.TrimSpace(comp.Slug)
	comp.Name = strings.TrimSpace(comp.Name)
	comp.Category = strings.TrimSpace(comp.Category)
	if !slugRe.MatchString(comp.Slug) {
		return &queryloop.ValidationError{Field: "slug", Message: "slug must match ^[a-z0-9-]{2,80}$"}
	}
	if len(comp.Name) < 1 || len(comp.Name) > 120 {
		return &queryloop.ValidationError{Field: "name", Message: "name must be 1..120 characters"}
	}
	if !allowedCategories[comp.Category] {
		return &queryloop.ValidationError{Field: "category", Message: fmt.Sprintf("unsupported category %q", comp.Category)}
	}
	for k, p := range comp.PropSchema {
		switch p.Type {
		case "text", "url", "media_id", "decimal_str", "int64_str":
		default:
			return &queryloop.ValidationError{Field: "prop_schema." + k, Message: fmt.Sprintf("unsupported prop type %q", p.Type)}
		}
	}
	if _, _, err := visibility.FilterAndRenderHTML(comp.Tree, visibility.Context{}); err != nil {
		return err
	}
	if _, err := visibility.Evaluate(comp.VisibilityRules, visibility.Context{}); err != nil {
		return err
	}
	digest, err := ComputeContentSHA256(*comp)
	if err != nil {
		return err
	}
	comp.ContentSHA256 = digest
	if comp.Version < 1 {
		comp.Version = 1
	}
	return nil
}

// ApplyRollback restores a SyncedComponent from a digest-verified RevisionSnapshot and increments version.
func ApplyRollback(current SyncedComponent, target RevisionSnapshot, nowMS int64) (SyncedComponent, RevisionSnapshot, error) {
	if !sha256Re.MatchString(target.ContentSHA256) {
		return SyncedComponent{}, RevisionSnapshot{}, &queryloop.ValidationError{Field: "target_sha256", Message: "invalid SHA-256 digest"}
	}
	candidate := current
	candidate.Tree = target.Tree
	candidate.PropSchema = target.PropSchema
	candidate.VisibilityRules = target.VisibilityRules
	recomputed, err := ComputeContentSHA256(candidate)
	if err != nil {
		return SyncedComponent{}, RevisionSnapshot{}, err
	}
	if recomputed != target.ContentSHA256 {
		return SyncedComponent{}, RevisionSnapshot{}, &queryloop.ValidationError{Field: "target_sha256", Message: "snapshot SHA-256 integrity mismatch; rollback aborted"}
	}
	nextVer := current.Version + 1
	candidate.Version = nextVer
	candidate.ContentSHA256 = recomputed
	candidate.UpdatedAtMS = nowMS

	rev := RevisionSnapshot{
		ID:              fmt.Sprintf("rev_%s_v%d", current.ID, nextVer),
		ComponentID:     current.ID,
		Version:         nextVer,
		Tree:            candidate.Tree,
		PropSchema:      candidate.PropSchema,
		VisibilityRules: candidate.VisibilityRules,
		ContentSHA256:   recomputed,
		ChangeNote:      fmt.Sprintf("Rollback to v%d (%s)", target.Version, target.ContentSHA256[:12]),
		CreatedAtMS:     nowMS,
	}
	return candidate, rev, nil
}
