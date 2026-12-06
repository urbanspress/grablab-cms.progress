// What this file does: Implements Milestone 5B editorial workflow state machine, role-based transition enforcement, immutable revision SHA-256 hashing, and parameterized SQLite/PostgreSQL queries.
// What happens if deleted: Go verification for Milestone 5B editorial governance, role checks, and database parity is lost.

package editorial

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"strconv"
	"strings"
)

// Canonical workflow statuses per GRABLAB-POWER-SUITE-SPEC-001 §4.2.
const (
	StatusDraft     = "draft"
	StatusInReview  = "in_review"
	StatusApproved  = "approved"
	StatusScheduled = "scheduled"
	StatusPublished = "published"
	StatusArchived  = "archived"
)

// Review decision audit tokens allowed by cms_editorial_reviews CHECK constraint.
const (
	DecisionSubmitted        = "submitted"
	DecisionComment          = "comment"
	DecisionChangesRequested = "changes_requested"
	DecisionApproved         = "approved"
	DecisionRejected         = "rejected"
	DecisionScheduled        = "scheduled"
	DecisionPublished        = "published"
	DecisionUnpublished      = "unpublished"
	DecisionRestored         = "restored"
)

var validAnchors = map[string]bool{
	"general":       true,
	"title":         true,
	"body":          true,
	"seo_meta":      true,
	"slug":          true,
	"custom_fields": true,
}

var validDecisions = map[string]bool{
	DecisionSubmitted:        true,
	DecisionComment:          true,
	DecisionChangesRequested: true,
	DecisionApproved:         true,
	DecisionRejected:         true,
	DecisionScheduled:        true,
	DecisionPublished:        true,
	DecisionUnpublished:      true,
	DecisionRestored:         true,
}

// ReviewRecord models a Milestone 5B cms_editorial_reviews row with ADR-025c base-10 wire strings.
type ReviewRecord struct {
	ID             string `json:"id"`
	EntryID        int64  `json:"entry_id"`
	EntryIDStr     string `json:"entry_id_str"`
	ReviewerUserID *int64 `json:"reviewer_user_id,omitempty"`
	AuthorUserID   *int64 `json:"author_user_id,omitempty"`
	FromStatus     string `json:"from_status"`
	ToStatus       string `json:"to_status"`
	Decision       string `json:"decision"`
	FieldAnchor    string `json:"field_anchor"`
	CommentText    string `json:"comment_text"`
	IsResolved     bool   `json:"is_resolved"`
	CreatedAtMs    int64  `json:"created_at_ms"`
	CreatedAtMsStr string `json:"created_at_ms_str"`
	UpdatedAtMs    int64  `json:"updated_at_ms"`
	UpdatedAtMsStr string `json:"updated_at_ms_str"`
}

// RevisionRecord models a Milestone 5B cms_entry_revisions snapshot.
type RevisionRecord struct {
	ID               string `json:"id"`
	EntryID          int64  `json:"entry_id"`
	EntryIDStr       string `json:"entry_id_str"`
	RevisionNum      int64  `json:"revision_num"`
	RevisionNumStr   string `json:"revision_num_str"`
	Title            string `json:"title"`
	Slug             string `json:"slug"`
	Status           string `json:"status"`
	BodyHTML         string `json:"body_html"`
	CustomFieldsJSON string `json:"custom_fields_json"`
	MetaTitle        string `json:"meta_title"`
	MetaDescription  string `json:"meta_description"`
	ContentSHA256    string `json:"content_sha256"`
	ChangeSummary    string `json:"change_summary"`
	CreatedBy        *int64 `json:"created_by,omitempty"`
	CreatedAtMs      int64  `json:"created_at_ms"`
	CreatedAtMsStr   string `json:"created_at_ms_str"`
}

// TransitionDecision represents the resolved state-machine outcome.
type TransitionDecision struct {
	FromStatus string
	ToStatus   string
	Decision   string
}

// IsValidWorkflowStatus reports whether s is a supported Milestone 5B entry status.
func IsValidWorkflowStatus(s string) bool {
	switch strings.ToLower(strings.TrimSpace(s)) {
	case StatusDraft, StatusInReview, StatusApproved, StatusScheduled, StatusPublished, StatusArchived:
		return true
	default:
		return false
	}
}

// NormalizeAnchor validates and normalizes an inline review field anchor.
func NormalizeAnchor(raw string) (string, error) {
	a := strings.ToLower(strings.TrimSpace(raw))
	if a == "" {
		return "general", nil
	}
	if !validAnchors[a] {
		return "", fmt.Errorf("invalid field_anchor %q", raw)
	}
	return a, nil
}

// ValidateDecision verifies a cms_editorial_reviews decision string.
func ValidateDecision(raw string) (string, error) {
	d := strings.ToLower(strings.TrimSpace(raw))
	if !validDecisions[d] {
		return "", fmt.Errorf("invalid editorial decision %q", raw)
	}
	return d, nil
}

// EvaluateTransition enforces Q3 multi-role governance across draft -> in_review -> approved -> scheduled -> published.
// Authors can only submit or withdraw their own drafts; only Editors and Admins can approve, request changes, schedule, publish, or unpublish.
func EvaluateTransition(role string, isOwnEntry bool, fromStatus, action string) (TransitionDecision, error) {
	r := strings.ToLower(strings.TrimSpace(role))
	cur := strings.ToLower(strings.TrimSpace(fromStatus))
	act := strings.ToLower(strings.TrimSpace(action))

	if r == "viewer" || (r != "admin" && r != "editor" && r != "author") {
		return TransitionDecision{}, errors.New("forbidden: viewer role has no editorial workflow access")
	}
	if r == "author" && !isOwnEntry {
		return TransitionDecision{}, errors.New("forbidden: authors may only manage their own entries")
	}

	switch act {
	case "submit", StatusInReview:
		if cur != StatusDraft {
			return TransitionDecision{}, fmt.Errorf("invalid transition: cannot submit entry from %q", cur)
		}
		return TransitionDecision{FromStatus: cur, ToStatus: StatusInReview, Decision: DecisionSubmitted}, nil

	case "withdraw":
		if cur != StatusInReview {
			return TransitionDecision{}, fmt.Errorf("invalid transition: cannot withdraw entry from %q", cur)
		}
		return TransitionDecision{FromStatus: cur, ToStatus: StatusDraft, Decision: DecisionComment}, nil

	case "request_changes", "reject":
		if r == "author" {
			return TransitionDecision{}, errors.New("forbidden: only editors or admins can request changes")
		}
		if cur != StatusInReview && cur != StatusApproved && cur != StatusScheduled {
			return TransitionDecision{}, fmt.Errorf("invalid transition: cannot request changes from %q", cur)
		}
		dec := DecisionChangesRequested
		if act == "reject" {
			dec = DecisionRejected
		}
		return TransitionDecision{FromStatus: cur, ToStatus: StatusDraft, Decision: dec}, nil

	case "approve", StatusApproved:
		if r == "author" {
			return TransitionDecision{}, errors.New("forbidden: authors cannot approve their own drafts")
		}
		if cur != StatusDraft && cur != StatusInReview {
			return TransitionDecision{}, fmt.Errorf("invalid transition: cannot approve entry from %q", cur)
		}
		return TransitionDecision{FromStatus: cur, ToStatus: StatusApproved, Decision: DecisionApproved}, nil

	case "schedule", StatusScheduled:
		if r == "author" {
			return TransitionDecision{}, errors.New("forbidden: authors cannot schedule entries")
		}
		if cur != StatusApproved && cur != StatusScheduled {
			return TransitionDecision{}, fmt.Errorf("invalid transition: entry must be approved before scheduling (current: %q)", cur)
		}
		return TransitionDecision{FromStatus: cur, ToStatus: StatusScheduled, Decision: DecisionScheduled}, nil

	case "publish", StatusPublished:
		if r == "author" {
			return TransitionDecision{}, errors.New("forbidden: authors cannot publish entries")
		}
		if cur != StatusDraft && cur != StatusInReview && cur != StatusApproved && cur != StatusScheduled {
			return TransitionDecision{}, fmt.Errorf("invalid transition: cannot publish entry from %q", cur)
		}
		return TransitionDecision{FromStatus: cur, ToStatus: StatusPublished, Decision: DecisionPublished}, nil

	case "unpublish", StatusDraft:
		if r == "author" {
			return TransitionDecision{}, errors.New("forbidden: authors cannot unpublish live entries")
		}
		if cur != StatusPublished && cur != StatusScheduled && cur != StatusApproved {
			return TransitionDecision{}, fmt.Errorf("invalid transition: cannot unpublish entry from %q", cur)
		}
		return TransitionDecision{FromStatus: cur, ToStatus: StatusDraft, Decision: DecisionUnpublished}, nil

	default:
		return TransitionDecision{}, fmt.Errorf("unsupported workflow action %q", action)
	}
}

// ComputeContentSHA256 returns the deterministic 64-char hex digest of an entry revision snapshot.
func ComputeContentSHA256(title, slug, bodyHTML, customFieldsJSON, metaTitle, metaDesc string) string {
	h := sha256.New()
	for _, part := range []string{title, slug, bodyHTML, customFieldsJSON, metaTitle, metaDesc} {
		h.Write([]byte(strconv.Itoa(len(part))))
		h.Write([]byte(":"))
		h.Write([]byte(part))
		h.Write([]byte("|"))
	}
	return hex.EncodeToString(h.Sum(nil))
}

// PostgresInsertReviewSQL returns the pgx/v5 $1..$N SQL statement for inserting a review row.
func PostgresInsertReviewSQL() string {
	return `INSERT INTO cms_editorial_reviews (id, entry_id, reviewer_user_id, author_user_id, from_status, to_status, decision, field_anchor, comment_text, is_resolved, created_at_ms, updated_at_ms) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`
}

// PostgresInsertRevisionSQL returns the pgx/v5 $1..$N SQL statement for inserting an entry revision.
func PostgresInsertRevisionSQL() string {
	return `INSERT INTO cms_entry_revisions (id, entry_id, revision_num, title, slug, status, body_html, custom_fields_json, meta_title, meta_description, content_sha256, change_summary, created_by, created_at_ms) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`
}

// InsertReviewSQLite inserts a validated cms_editorial_reviews record using parameterized bindings.
func InsertReviewSQLite(ctx context.Context, db *sql.DB, rev ReviewRecord) error {
	anchor, err := NormalizeAnchor(rev.FieldAnchor)
	if err != nil {
		return err
	}
	dec, err := ValidateDecision(rev.Decision)
	if err != nil {
		return err
	}
	if strings.TrimSpace(rev.ID) == "" {
		return errors.New("review id is required")
	}
	resolved := int64(0)
	if rev.IsResolved {
		resolved = 1
	}
	_, err = db.ExecContext(ctx,
		`INSERT INTO cms_editorial_reviews (id, entry_id, reviewer_user_id, author_user_id, from_status, to_status, decision, field_anchor, comment_text, is_resolved, created_at_ms, updated_at_ms) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
		rev.ID, rev.EntryID, rev.ReviewerUserID, rev.AuthorUserID, rev.FromStatus, rev.ToStatus, dec, anchor, rev.CommentText, resolved, rev.CreatedAtMs, rev.UpdatedAtMs,
	)
	return err
}

// InsertRevisionSQLite appends an immutable cms_entry_revisions snapshot with deterministic SHA-256.
func InsertRevisionSQLite(ctx context.Context, db *sql.DB, r RevisionRecord) (RevisionRecord, error) {
	if strings.TrimSpace(r.ID) == "" {
		return RevisionRecord{}, errors.New("revision id is required")
	}
	if r.RevisionNum < 1 {
		return RevisionRecord{}, errors.New("revision_num must be >= 1")
	}
	if r.CustomFieldsJSON == "" {
		r.CustomFieldsJSON = "{}"
	}
	if r.ContentSHA256 == "" {
		r.ContentSHA256 = ComputeContentSHA256(r.Title, r.Slug, r.BodyHTML, r.CustomFieldsJSON, r.MetaTitle, r.MetaDescription)
	}
	_, err := db.ExecContext(ctx,
		`INSERT INTO cms_entry_revisions (id, entry_id, revision_num, title, slug, status, body_html, custom_fields_json, meta_title, meta_description, content_sha256, change_summary, created_by, created_at_ms) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		r.ID, r.EntryID, r.RevisionNum, r.Title, r.Slug, r.Status, r.BodyHTML, r.CustomFieldsJSON, r.MetaTitle, r.MetaDescription, r.ContentSHA256, r.ChangeSummary, r.CreatedBy, r.CreatedAtMs,
	)
	if err != nil {
		return RevisionRecord{}, err
	}
	r.EntryIDStr = strconv.FormatInt(r.EntryID, 10)
	r.RevisionNumStr = strconv.FormatInt(r.RevisionNum, 10)
	r.CreatedAtMsStr = strconv.FormatInt(r.CreatedAtMs, 10)
	return r, nil
}
