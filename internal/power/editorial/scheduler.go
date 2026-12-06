// What this file does: Implements Milestone 5B multi-worker fenced compare-and-set leasing for scheduled publish/unpublish jobs across SQLite and PostgreSQL 18.
// What happens if deleted: Multi-worker scheduled publishing race safety and fenced lease verification are lost.

package editorial

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strconv"
	"strings"
)

const DefaultLeaseTTLMs int64 = 30000

// ScheduleRecord models a Milestone 5B cms_entry_schedules row.
type ScheduleRecord struct {
	ID               string `json:"id"`
	EntryID          int64  `json:"entry_id"`
	EntryIDStr       string `json:"entry_id_str"`
	Action           string `json:"action"`
	ScheduledForMs   int64  `json:"scheduled_for_ms"`
	ScheduledForStr  string `json:"scheduled_for_ms_str"`
	Status           string `json:"status"`
	LeaseOwner       string `json:"lease_owner"`
	LeaseExpiresAtMs int64  `json:"lease_expires_at_ms"`
	FenceToken       int64  `json:"fence_token"`
	FenceTokenStr    string `json:"fence_token_str"`
	LastError        string `json:"last_error"`
}

// TickSummary reports one scheduler sweep pass.
type TickSummary struct {
	WorkerID         string  `json:"worker_id"`
	LeasedCount      int64   `json:"leased_count"`
	CompletedCount   int64   `json:"completed_count"`
	PublishedIDs     []int64 `json:"published_ids"`
	UnpublishedIDs   []int64 `json:"unpublished_ids"`
	ContentionSkips  int64   `json:"contention_skips"`
	FailedCount      int64   `json:"failed_count"`
}

// PostgresAcquireLeaseSQL returns the pgx/v5 $1..$N atomic fenced compare-and-set lease UPDATE.
func PostgresAcquireLeaseSQL() string {
	return `UPDATE cms_entry_schedules SET status = 'leased', lease_owner = $1, lease_expires_at_ms = $2, fence_token = fence_token + 1, updated_at_ms = $3 WHERE id = $4 AND fence_token = $5 AND (status = 'pending' OR (status = 'leased' AND lease_expires_at_ms < $6))`
}

// InsertScheduleSQLite inserts a validated publish/unpublish schedule into SQLite.
func InsertScheduleSQLite(ctx context.Context, db *sql.DB, s ScheduleRecord, nowMs int64) error {
	if strings.TrimSpace(s.ID) == "" {
		return errors.New("schedule id is required")
	}
	if s.Action != "publish" && s.Action != "unpublish" {
		return fmt.Errorf("invalid schedule action %q", s.Action)
	}
	if s.ScheduledForMs < 0 {
		return errors.New("scheduled_for_ms must be >= 0")
	}
	_, err := db.ExecContext(ctx,
		`INSERT INTO cms_entry_schedules (id, entry_id, action, scheduled_for_ms, status, lease_owner, lease_expires_at_ms, fence_token, last_error, created_by, created_at_ms, updated_at_ms) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
		s.ID, s.EntryID, s.Action, s.ScheduledForMs, "pending", "", 0, 1, "", nil, nowMs, nowMs,
	)
	return err
}

// AcquireLeaseSQLite atomically claims a due schedule using fenced compare-and-set.
// Returns (newFenceToken, true, nil) on win, or (0, false, nil) when another worker holds the lease.
func AcquireLeaseSQLite(ctx context.Context, db *sql.DB, schedID string, expectedFence int64, workerID string, nowMs, ttlMs int64) (int64, bool, error) {
	if ttlMs <= 0 {
		ttlMs = DefaultLeaseTTLMs
	}
	res, err := db.ExecContext(ctx,
		`UPDATE cms_entry_schedules SET status = 'leased', lease_owner = ?, lease_expires_at_ms = ?, fence_token = fence_token + 1, updated_at_ms = ? WHERE id = ? AND fence_token = ? AND (status = 'pending' OR (status = 'leased' AND lease_expires_at_ms < ?))`,
		workerID, nowMs+ttlMs, nowMs, schedID, expectedFence, nowMs,
	)
	if err != nil {
		return 0, false, err
	}
	n, err := res.RowsAffected()
	if err != nil || n != 1 {
		return 0, false, err
	}
	return expectedFence + 1, true, nil
}

// TickDueSchedulesSQLite executes one multi-worker-safe sweep of due publish/unpublish schedules.
func TickDueSchedulesSQLite(ctx context.Context, db *sql.DB, workerID string, nowMs int64, nowISO string) (TickSummary, error) {
	summary := TickSummary{WorkerID: workerID}
	rows, err := db.QueryContext(ctx,
		`SELECT id, entry_id, action, scheduled_for_ms, status, lease_owner, lease_expires_at_ms, fence_token FROM cms_entry_schedules WHERE scheduled_for_ms <= ? AND (status = 'pending' OR (status = 'leased' AND lease_expires_at_ms < ?)) ORDER BY scheduled_for_ms ASC, id ASC LIMIT 50`,
		nowMs, nowMs,
	)
	if err != nil {
		return summary, err
	}
	var candidates []ScheduleRecord
	for rows.Next() {
		var s ScheduleRecord
		if err := rows.Scan(&s.ID, &s.EntryID, &s.Action, &s.ScheduledForMs, &s.Status, &s.LeaseOwner, &s.LeaseExpiresAtMs, &s.FenceToken); err != nil {
			_ = rows.Close()
			return summary, err
		}
		candidates = append(candidates, s)
	}
	_ = rows.Close()

	for _, cand := range candidates {
		newFence, won, err := AcquireLeaseSQLite(ctx, db, cand.ID, cand.FenceToken, workerID, nowMs, DefaultLeaseTTLMs)
		if err != nil {
			summary.FailedCount++
			continue
		}
		if !won {
			summary.ContentionSkips++
			continue
		}
		summary.LeasedCount++

		var curStatus string
		var curPubAt sql.NullString
		var authorID sql.NullInt64
		err = db.QueryRowContext(ctx, `SELECT status, published_at, author_id FROM entries WHERE id = ?`, cand.EntryID).Scan(&curStatus, &curPubAt, &authorID)
		if err != nil {
			_, _ = db.ExecContext(ctx, `UPDATE cms_entry_schedules SET status = 'failed', last_error = ?, updated_at_ms = ? WHERE id = ? AND fence_token = ?`, err.Error(), nowMs, cand.ID, newFence)
			summary.FailedCount++
			continue
		}

		tx, err := db.BeginTx(ctx, nil)
		if err != nil {
			summary.FailedCount++
			continue
		}

		targetStatus := StatusPublished
		dec := DecisionPublished
		pubAtVal := nowISO
		if curPubAt.Valid && strings.TrimSpace(curPubAt.String) != "" {
			pubAtVal = curPubAt.String
		}
		if cand.Action == "unpublish" {
			targetStatus = StatusDraft
			dec = DecisionUnpublished
			if curPubAt.Valid {
				pubAtVal = curPubAt.String
			} else {
				pubAtVal = ""
			}
		}

		if cand.Action == "publish" {
			_, err = tx.ExecContext(ctx, `UPDATE entries SET status = ?, published_at = ?, updated_at = ? WHERE id = ?`, targetStatus, pubAtVal, nowISO, cand.EntryID)
		} else {
			_, err = tx.ExecContext(ctx, `UPDATE entries SET status = ?, updated_at = ? WHERE id = ?`, targetStatus, nowISO, cand.EntryID)
		}
		if err != nil {
			_ = tx.Rollback()
			summary.FailedCount++
			continue
		}

		resFin, err := tx.ExecContext(ctx,
			`UPDATE cms_entry_schedules SET status = 'completed', last_error = '', updated_at_ms = ? WHERE id = ? AND status = 'leased' AND fence_token = ?`,
			nowMs, cand.ID, newFence,
		)
		if err != nil {
			_ = tx.Rollback()
			summary.FailedCount++
			continue
		}
		aff, _ := resFin.RowsAffected()
		if aff != 1 {
			_ = tx.Rollback()
			summary.ContentionSkips++
			continue
		}

		var authPtr *int64
		if authorID.Valid {
			v := authorID.Int64
			authPtr = &v
		}
		revID := "erev_sched_" + cand.ID + "_" + strconv.FormatInt(newFence, 10)
		_, err = tx.ExecContext(ctx,
			`INSERT INTO cms_editorial_reviews (id, entry_id, reviewer_user_id, author_user_id, from_status, to_status, decision, field_anchor, comment_text, is_resolved, created_at_ms, updated_at_ms) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
			revID, cand.EntryID, nil, authPtr, curStatus, targetStatus, dec, "general", "Scheduled " + cand.Action + " executed by " + workerID, 1, nowMs, nowMs,
		)
		if err != nil {
			_ = tx.Rollback()
			summary.FailedCount++
			continue
		}
		if err := tx.Commit(); err != nil {
			summary.FailedCount++
			continue
		}

		summary.CompletedCount++
		if cand.Action == "publish" {
			summary.PublishedIDs = append(summary.PublishedIDs, cand.EntryID)
		} else {
			summary.UnpublishedIDs = append(summary.UnpublishedIDs, cand.EntryID)
		}
	}
	return summary, nil
}
