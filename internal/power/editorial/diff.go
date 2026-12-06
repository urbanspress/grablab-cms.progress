// What this file does: Computes pure-Go LCS line-by-line semantic diffs across entry revision fields (with ADR-025c int64 wire strings) and supports non-destructive revision restore.
// What happens if deleted: Milestone 5B side-by-side semantic revision diffing and non-destructive restore verification are lost.

package editorial

import (
	"context"
	"database/sql"
	"errors"
	"strconv"
	"strings"
)

// DiffHunk models one aligned line inside a semantic revision diff.
type DiffHunk struct {
	Op       string `json:"op"`
	LineA    int64  `json:"line_a"`
	LineAStr string `json:"line_a_str"`
	LineB    int64  `json:"line_b"`
	LineBStr string `json:"line_b_str"`
	Text     string `json:"text"`
}

// FieldDiff groups all hunks for a single entry field.
type FieldDiff struct {
	Field   string     `json:"field"`
	Label   string     `json:"label"`
	Changed bool       `json:"changed"`
	Hunks   []DiffHunk `json:"hunks"`
}

// RevisionDiffReport aggregates field-level diffs and exact int64 summary counts.
type RevisionDiffReport struct {
	EntryID           int64       `json:"entry_id"`
	EntryIDStr        string      `json:"entry_id_str"`
	FromRevision      int64       `json:"from_revision"`
	FromRevisionStr   string      `json:"from_revision_str"`
	ToRevision        int64       `json:"to_revision"`
	ToRevisionStr     string      `json:"to_revision_str"`
	AddedLines        int64       `json:"added_lines"`
	AddedLinesStr     string      `json:"added_lines_str"`
	DeletedLines      int64       `json:"deleted_lines"`
	DeletedLinesStr   string      `json:"deleted_lines_str"`
	UnchangedLines    int64       `json:"unchanged_lines"`
	UnchangedLinesStr string      `json:"unchanged_lines_str"`
	Fields            []FieldDiff `json:"fields"`
}

func splitLines(raw string) []string {
	if raw == "" {
		return nil
	}
	norm := strings.ReplaceAll(raw, "\r\n", "\n")
	return strings.Split(norm, "\n")
}

// DiffLines computes a deterministic LCS line diff between textA and textB.
func DiffLines(textA, textB string) []DiffHunk {
	a := splitLines(textA)
	b := splitLines(textB)
	m, n := len(a), len(b)

	// DP table of LCS lengths (bounded cleanly for CMS entry text).
	dp := make([][]int, m+1)
	for i := range dp {
		dp[i] = make([]int, n+1)
	}
	for i := m - 1; i >= 0; i-- {
		for j := n - 1; j >= 0; j-- {
			if a[i] == b[j] {
				dp[i][j] = dp[i+1][j+1] + 1
			} else if dp[i+1][j] >= dp[i][j+1] {
				dp[i][j] = dp[i+1][j]
			} else {
				dp[i][j] = dp[i][j+1]
			}
		}
	}

	var hunks []DiffHunk
	i, j := 0, 0
	var la, lb int64 = 1, 1
	for i < m && j < n {
		if a[i] == b[j] {
			hunks = append(hunks, DiffHunk{
				Op:       "eq",
				LineA:    la,
				LineAStr: strconv.FormatInt(la, 10),
				LineB:    lb,
				LineBStr: strconv.FormatInt(lb, 10),
				Text:     a[i],
			})
			i++
			j++
			la++
			lb++
		} else if dp[i+1][j] >= dp[i][j+1] {
			hunks = append(hunks, DiffHunk{
				Op:       "del",
				LineA:    la,
				LineAStr: strconv.FormatInt(la, 10),
				LineB:    0,
				LineBStr: "0",
				Text:     a[i],
			})
			i++
			la++
		} else {
			hunks = append(hunks, DiffHunk{
				Op:       "add",
				LineA:    0,
				LineAStr: "0",
				LineB:    lb,
				LineBStr: strconv.FormatInt(lb, 10),
				Text:     b[j],
			})
			j++
			lb++
		}
	}
	for i < m {
		hunks = append(hunks, DiffHunk{
			Op:       "del",
			LineA:    la,
			LineAStr: strconv.FormatInt(la, 10),
			LineB:    0,
			LineBStr: "0",
			Text:     a[i],
		})
		i++
		la++
	}
	for j < n {
		hunks = append(hunks, DiffHunk{
			Op:       "add",
			LineA:    0,
			LineAStr: "0",
			LineB:    lb,
			LineBStr: strconv.FormatInt(lb, 10),
			Text:     b[j],
		})
		j++
		lb++
	}
	return hunks
}

// CompareRevisions builds a full multi-field RevisionDiffReport between fromRev and toRev.
func CompareRevisions(fromRev, toRev RevisionRecord) RevisionDiffReport {
	specs := []struct {
		field string
		label string
		a     string
		b     string
	}{
		{"title", "Title", fromRev.Title, toRev.Title},
		{"slug", "Slug", fromRev.Slug, toRev.Slug},
		{"meta_title", "SEO Meta Title", fromRev.MetaTitle, toRev.MetaTitle},
		{"meta_description", "SEO Meta Description", fromRev.MetaDescription, toRev.MetaDescription},
		{"custom_fields_json", "Custom Fields JSON", fromRev.CustomFieldsJSON, toRev.CustomFieldsJSON},
		{"body_html", "Body Content", fromRev.BodyHTML, toRev.BodyHTML},
	}

	report := RevisionDiffReport{
		EntryID:         toRev.EntryID,
		EntryIDStr:      strconv.FormatInt(toRev.EntryID, 10),
		FromRevision:    fromRev.RevisionNum,
		FromRevisionStr: strconv.FormatInt(fromRev.RevisionNum, 10),
		ToRevision:      toRev.RevisionNum,
		ToRevisionStr:   strconv.FormatInt(toRev.RevisionNum, 10),
		Fields:          make([]FieldDiff, 0, len(specs)),
	}

	for _, s := range specs {
		hunks := DiffLines(s.a, s.b)
		changed := s.a != s.b
		for _, h := range hunks {
			switch h.Op {
			case "add":
				report.AddedLines++
			case "del":
				report.DeletedLines++
			case "eq":
				report.UnchangedLines++
			}
		}
		report.Fields = append(report.Fields, FieldDiff{
			Field:   s.field,
			Label:   s.label,
			Changed: changed,
			Hunks:   hunks,
		})
	}
	report.AddedLinesStr = strconv.FormatInt(report.AddedLines, 10)
	report.DeletedLinesStr = strconv.FormatInt(report.DeletedLines, 10)
	report.UnchangedLinesStr = strconv.FormatInt(report.UnchangedLines, 10)
	return report
}

// RestoreRevisionSQLite atomically restores a historical revision's content into entries and appends revision max+1.
func RestoreRevisionSQLite(ctx context.Context, db *sql.DB, entryID int64, targetRevID string, actorUserID *int64, newRevID, newReviewID string, nowMs int64, nowISO string) (RevisionRecord, error) {
	if strings.TrimSpace(newRevID) == "" || strings.TrimSpace(newReviewID) == "" {
		return RevisionRecord{}, errors.New("new revision and review IDs are required")
	}
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return RevisionRecord{}, err
	}
	defer func() { _ = tx.Rollback() }()

	var target RevisionRecord
	err = tx.QueryRowContext(ctx,
		`SELECT id, entry_id, revision_num, title, slug, status, body_html, custom_fields_json, meta_title, meta_description, content_sha256 FROM cms_entry_revisions WHERE id = ? AND entry_id = ?`,
		targetRevID, entryID,
	).Scan(&target.ID, &target.EntryID, &target.RevisionNum, &target.Title, &target.Slug, &target.Status, &target.BodyHTML, &target.CustomFieldsJSON, &target.MetaTitle, &target.MetaDescription, &target.ContentSHA256)
	if err != nil {
		return RevisionRecord{}, err
	}

	var curSlug, curStatus string
	var authorID sql.NullInt64
	err = tx.QueryRowContext(ctx, `SELECT slug, status, author_id FROM entries WHERE id = ?`, entryID).Scan(&curSlug, &curStatus, &authorID)
	if err != nil {
		return RevisionRecord{}, err
	}

	var maxRev int64
	if err := tx.QueryRowContext(ctx, `SELECT COALESCE(MAX(revision_num), 0) FROM cms_entry_revisions WHERE entry_id = ?`, entryID).Scan(&maxRev); err != nil {
		return RevisionRecord{}, err
	}
	nextRevNum := maxRev + 1

	if _, err := tx.ExecContext(ctx,
		`UPDATE entries SET title = ?, body_html = ?, custom_fields_json = ?, meta_title = ?, meta_description = ?, updated_at = ? WHERE id = ?`,
		target.Title, target.BodyHTML, target.CustomFieldsJSON, target.MetaTitle, target.MetaDescription, nowISO, entryID,
	); err != nil {
		return RevisionRecord{}, err
	}

	sha := ComputeContentSHA256(target.Title, curSlug, target.BodyHTML, target.CustomFieldsJSON, target.MetaTitle, target.MetaDescription)
	summary := "Restored from revision #" + strconv.FormatInt(target.RevisionNum, 10)
	if _, err := tx.ExecContext(ctx,
		`INSERT INTO cms_entry_revisions (id, entry_id, revision_num, title, slug, status, body_html, custom_fields_json, meta_title, meta_description, content_sha256, change_summary, created_by, created_at_ms) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		newRevID, entryID, nextRevNum, target.Title, curSlug, curStatus, target.BodyHTML, target.CustomFieldsJSON, target.MetaTitle, target.MetaDescription, sha, summary, actorUserID, nowMs,
	); err != nil {
		return RevisionRecord{}, err
	}

	var authPtr *int64
	if authorID.Valid {
		v := authorID.Int64
		authPtr = &v
	}
	if _, err := tx.ExecContext(ctx,
		`INSERT INTO cms_editorial_reviews (id, entry_id, reviewer_user_id, author_user_id, from_status, to_status, decision, field_anchor, comment_text, is_resolved, created_at_ms, updated_at_ms) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
		newReviewID, entryID, actorUserID, authPtr, curStatus, curStatus, DecisionRestored, "general", summary, 1, nowMs, nowMs,
	); err != nil {
		return RevisionRecord{}, err
	}

	if err := tx.Commit(); err != nil {
		return RevisionRecord{}, err
	}

	return RevisionRecord{
		ID:               newRevID,
		EntryID:          entryID,
		EntryIDStr:       strconv.FormatInt(entryID, 10),
		RevisionNum:      nextRevNum,
		RevisionNumStr:   strconv.FormatInt(nextRevNum, 10),
		Title:            target.Title,
		Slug:             curSlug,
		Status:           curStatus,
		BodyHTML:         target.BodyHTML,
		CustomFieldsJSON: target.CustomFieldsJSON,
		MetaTitle:        target.MetaTitle,
		MetaDescription:  target.MetaDescription,
		ContentSHA256:    sha,
		ChangeSummary:    summary,
		CreatedBy:        actorUserID,
		CreatedAtMs:      nowMs,
		CreatedAtMsStr:   strconv.FormatInt(nowMs, 10),
	}, nil
}
