// What this file does: Validates Milestone 4B 6-pillar int64 0-100 health scorecards, grex_site_memory secret/PII redaction, and SHA-256 Preview & Fix snapshots.
// What happens if deleted: Go unit verification for Milestone 4B exact int64 grading, secret filtering, and snapshot digests is lost.

package healthmemory

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"regexp"
	"strconv"
	"strings"
)

// PillarScore represents one of the six deterministic health scorecard pillars using exact int64 arithmetic.
type PillarScore struct {
	Key      string `json:"key"`
	Label    string `json:"label"`
	Score    int64  `json:"score"`
	ScoreStr string `json:"score_str"`
	MaxScore int64  `json:"max_score"`
	MaxStr   string `json:"max_score_str"`
}

// Scorecard summarizes a 0-100 health run with ADR-025c base-10 wire strings.
type Scorecard struct {
	TotalScore int64         `json:"total_score"`
	TotalStr   string        `json:"total_score_str"`
	Grade      string        `json:"grade"`
	DeltaScore int64         `json:"delta_score"`
	DeltaStr   string        `json:"delta_score_str"`
	Pillars    []PillarScore `json:"pillar_scores"`
}

// MemoryEntry models a persistent grex_site_memory rule.
type MemoryEntry struct {
	Category      string `json:"category"`
	MemoryKey     string `json:"memory_key"`
	SummaryText   string `json:"summary_text"`
	ConfidenceBps int64  `json:"confidence_bps"`
	IsPinned      bool   `json:"is_pinned"`
}

var allowedCategories = map[string]bool{
	"brand_voice":            true,
	"forbidden_terms":        true,
	"visual_rules":           true,
	"content_pillars":        true,
	"architecture_decisions": true,
	"operator_preferences":   true,
	"tokens_palette":         true,
	"content_structures":     true,
	"audit_decisions":        true,
}

var (
	memoryKeyRe   = regexp.MustCompile(`^[a-zA-Z0-9_.:-]{1,128}$`)
	secretPattern = regexp.MustCompile(`(?i)(-----BEGIN\s+[A-Z ]*PRIVATE\s+KEY-----|sk-[a-z0-9]{16,}|ghp_[a-z0-9]{20,}|bearer\s+[a-z0-9._-]{16,}|password\s*[:=]\s*\S+|api[_-]?key\s*[:=]\s*\S+|\b\d{3}-\d{2}-\d{4}\b)`)
	emailPattern  = regexp.MustCompile(`[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}`)
)

// ScoreToGrade converts an exact int64 0-100 score to an A+..F letter grade.
func ScoreToGrade(score int64) string {
	switch {
	case score >= 95:
		return "A+"
	case score >= 90:
		return "A"
	case score >= 80:
		return "B"
	case score >= 70:
		return "C"
	case score >= 60:
		return "D"
	default:
		return "F"
	}
}

// FormatDelta converts an exact int64 score delta into a signed wire string (e.g. "+10", "-10", "0").
func FormatDelta(delta int64) string {
	if delta > 0 {
		return "+" + strconv.FormatInt(delta, 10)
	}
	return strconv.FormatInt(delta, 10)
}

// ComputeScorecard validates pillar bounds and computes exact int64 0-100 total, grade, and delta.
func ComputeScorecard(semantic, a11y, dbMoney, security, assetSpeed, seoBrand, prevScore int64, hasPrev bool) (Scorecard, error) {
	specs := []struct {
		key   string
		label string
		val   int64
		max   int64
	}{
		{"semantic_html", "1. HTML5 Semantic Purity", semantic, 20},
		{"accessibility", "2. WCAG AA/AAA Accessibility", a11y, 20},
		{"database_money", "3. DB & Exact Money Integrity", dbMoney, 15},
		{"security", "4. Security Posture", security, 15},
		{"asset_speed", "5. Core Web Vitals & Asset Hygiene", assetSpeed, 15},
		{"seo_brand", "6. SEO & Brand Completeness", seoBrand, 15},
	}

	var total int64
	pillars := make([]PillarScore, 0, len(specs))
	for _, s := range specs {
		if s.val < 0 || s.val > s.max {
			return Scorecard{}, fmt.Errorf("pillar %s score %d out of range [0..%d]", s.key, s.val, s.max)
		}
		total += s.val
		pillars = append(pillars, PillarScore{
			Key:      s.key,
			Label:    s.label,
			Score:    s.val,
			ScoreStr: strconv.FormatInt(s.val, 10),
			MaxScore: s.max,
			MaxStr:   strconv.FormatInt(s.max, 10),
		})
	}
	var delta int64
	if hasPrev {
		delta = total - prevScore
	}
	return Scorecard{
		TotalScore: total,
		TotalStr:   strconv.FormatInt(total, 10),
		Grade:      ScoreToGrade(total),
		DeltaScore: delta,
		DeltaStr:   FormatDelta(delta),
		Pillars:    pillars,
	}, nil
}

// ContainsSecretOrPII detects private keys, API tokens, passwords, SSNs, or personal emails.
func ContainsSecretOrPII(text string) bool {
	return secretPattern.MatchString(text) || emailPattern.MatchString(text)
}

// ValidateMemoryEntry enforces category, key, length, secret/PII redaction, and exact 0..10000 bps confidence.
func ValidateMemoryEntry(entry MemoryEntry) error {
	cat := strings.TrimSpace(strings.ToLower(entry.Category))
	if !allowedCategories[cat] {
		return fmt.Errorf("unsupported grex_site_memory category %q", entry.Category)
	}
	key := strings.TrimSpace(entry.MemoryKey)
	if !memoryKeyRe.MatchString(key) {
		return fmt.Errorf("invalid memory_key %q", entry.MemoryKey)
	}
	summary := strings.TrimSpace(entry.SummaryText)
	if len(summary) < 1 || len(summary) > 2000 {
		return fmt.Errorf("summary_text must be 1..2000 characters")
	}
	if entry.ConfidenceBps < 0 || entry.ConfidenceBps > 10000 {
		return fmt.Errorf("confidence_bps %d must be between 0 and 10000", entry.ConfidenceBps)
	}
	if ContainsSecretOrPII(summary) || ContainsSecretOrPII(key) {
		return fmt.Errorf("secret or PII patterns are strictly forbidden in grex_site_memory")
	}
	return nil
}

// ComputeBundleSHA256 computes a canonical 64-char hex SHA-256 digest for a Preview & Fix snapshot bundle.
func ComputeBundleSHA256(findingID, preStateJSON, postStateJSON string) (string, error) {
	payload := struct {
		FindingID string `json:"finding_id"`
		PreState  string `json:"pre_state_json"`
		PostState string `json:"post_state_json"`
	}{
		FindingID: strings.TrimSpace(findingID),
		PreState:  preStateJSON,
		PostState: postStateJSON,
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return "", err
	}
	sum := sha256.Sum256(raw)
	return hex.EncodeToString(sum[:]), nil
}
