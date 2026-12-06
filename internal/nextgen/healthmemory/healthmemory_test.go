// What this file does: Unit tests verifying Milestone 4B exact int64 0-100 health scorecards, secret/PII rejection in grex_site_memory, and SHA-256 snapshot digests.
// What happens if deleted: Go unit tests stop protecting Milestone 4B scoring and redaction invariants.

package healthmemory

import "testing"

func TestComputeScorecardExactInt64(t *testing.T) {
	sc, err := ComputeScorecard(20, 18, 15, 15, 12, 10, 80, true)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if sc.TotalScore != 90 || sc.TotalStr != "90" {
		t.Fatalf("expected total 90, got %d (%s)", sc.TotalScore, sc.TotalStr)
	}
	if sc.Grade != "A" {
		t.Fatalf("expected grade A, got %s", sc.Grade)
	}
	if sc.DeltaScore != 10 || sc.DeltaStr != "+10" {
		t.Fatalf("expected delta +10, got %d (%s)", sc.DeltaScore, sc.DeltaStr)
	}

	if _, err := ComputeScorecard(21, 20, 15, 15, 15, 15, 0, false); err == nil {
		t.Fatalf("expected out-of-range pillar score error")
	}
}

func TestValidateMemoryEntryRedaction(t *testing.T) {
	okEntry := MemoryEntry{
		Category:      "brand_voice",
		MemoryKey:     "editorial_tone",
		SummaryText:   "Write in concise plain English with WCAG AA verified tokens.",
		ConfidenceBps: 9500,
		IsPinned:      true,
	}
	if err := ValidateMemoryEntry(okEntry); err != nil {
		t.Fatalf("expected valid memory entry, got %v", err)
	}

	badSecrets := []string{
		"Use api_key=supersecret123456 for production",
		"Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9",
		"Contact owner@example.com for password",
		"-----BEGIN RSA PRIVATE KEY-----",
	}
	for _, txt := range badSecrets {
		bad := okEntry
		bad.SummaryText = txt
		if err := ValidateMemoryEntry(bad); err == nil {
			t.Fatalf("expected secret/PII rejection for %q", txt)
		}
	}
}

func TestComputeBundleSHA256(t *testing.T) {
	d1, err := ComputeBundleSHA256("fnd_1", `{"meta":""}`, `{"meta":"ok"}`)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	d2, err := ComputeBundleSHA256("fnd_1", `{"meta":""}`, `{"meta":"ok"}`)
	if err != nil || d1 != d2 || len(d1) != 64 {
		t.Fatalf("expected deterministic 64-char sha256, got %q vs %q", d1, d2)
	}
}
