// What this file does: Implements Milestone 5A Visual Form validation, exact int64 ADR-025c field parsing, semantic HTML5 <form>/<fieldset> rendering (zero <div>, zero inline style=""), spam detection, formula-safe CSV export, and parameterized SQLite/PostgreSQL queries.
// What happens if deleted: Go verification for Milestone 5A form schemas, semantic HTML rendering, spam detection, CSV sanitization, and database parity is lost.

package forms

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/csv"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"net/url"
	"regexp"
	"strconv"
	"strings"
)

var (
	formSlugRe = regexp.MustCompile(`^[a-z0-9-]{2,80}$`)
	fieldKeyRe = regexp.MustCompile(`^[a-z][a-z0-9_]{0,63}$`)
	emailRe    = regexp.MustCompile(`^[^\s@]+@[^\s@]+\.[^\s@]+$`)
)

var reservedPrefixes = []string{
	"/admin", "/api", "/static", "/media", "/login", "/logout", "/setup", "/search", "/shop", "/_health", "/_ready", "/robots.txt", "/sitemap.xml",
}

var allowedFieldTypes = map[string]bool{
	"text":     true,
	"email":    true,
	"textarea": true,
	"number":   true,
	"int64":    true,
	"select":   true,
	"radio":    true,
	"checkbox": true,
	"date":     true,
	"url":      true,
	"tel":      true,
	"hidden":   true,
}

// FormDefinition models a Milestone 5A cms_forms row.
type FormDefinition struct {
	ID                string `json:"id"`
	Slug              string `json:"slug"`
	Title             string `json:"title"`
	Description       string `json:"description"`
	Status            string `json:"status"`
	SubmitLabel       string `json:"submit_label"`
	SuccessMessage    string `json:"success_message"`
	RedirectURL       string `json:"redirect_url"`
	HoneypotFieldName string `json:"honeypot_field_name"`
	RateLimitPerMin   int64  `json:"rate_limit_per_min"`
	RateLimitStr      string `json:"rate_limit_per_min_str"`
	MinSubmitMs       int64  `json:"min_submit_ms"`
	MinSubmitMsStr    string `json:"min_submit_ms_str"`
	WebhookURL        string `json:"webhook_url"`
	WebhookEnabled    bool   `json:"webhook_enabled"`
	CreatedAtMs       int64  `json:"created_at_ms"`
	CreatedAtMsStr    string `json:"created_at_ms_str"`
	UpdatedAtMs       int64  `json:"updated_at_ms"`
	UpdatedAtMsStr    string `json:"updated_at_ms_str"`
}

// FormField models a Milestone 5A cms_form_fields row.
type FormField struct {
	ID          string   `json:"id"`
	FormID      string   `json:"form_id"`
	FieldKey    string   `json:"field_key"`
	FieldType   string   `json:"field_type"`
	Label       string   `json:"label"`
	Placeholder string   `json:"placeholder"`
	HelpText    string   `json:"help_text"`
	IsRequired  bool     `json:"is_required"`
	Options     []string `json:"options"`
	SortOrder   int64    `json:"sort_order"`
	SortStr     string   `json:"sort_order_str"`
	WidthCols   int64    `json:"width_cols"`
	WidthStr    string   `json:"width_cols_str"`
}

// SubmissionRecord models a Milestone 5A cms_form_submissions row.
type SubmissionRecord struct {
	ID               string            `json:"id"`
	FormID           string            `json:"form_id"`
	Status           string            `json:"status"`
	Payload          map[string]string `json:"payload"`
	PayloadSHA256    string            `json:"payload_sha256"`
	WebhookStatus    string            `json:"webhook_status"`
	WebhookHTTPCode  int64             `json:"webhook_http_code"`
	WebhookCodeStr   string            `json:"webhook_http_code_str"`
	WebhookAttempts  int64             `json:"webhook_attempts"`
	WebhookAttemptSt string            `json:"webhook_attempts_str"`
	WebhookLastError string            `json:"webhook_last_error"`
	CreatedAtMs      int64             `json:"created_at_ms"`
	CreatedAtMsStr   string            `json:"created_at_ms_str"`
}

// ValidateFormSlug verifies slug syntax and blocks reserved system routes.
func ValidateFormSlug(slug string) (string, error) {
	norm := strings.ToLower(strings.TrimSpace(slug))
	if !formSlugRe.MatchString(norm) {
		return "", errors.New("form slug must be 2..80 lowercase letters, digits, or hyphens")
	}
	candidate := "/forms/" + norm
	for _, p := range reservedPrefixes {
		if candidate == p || strings.HasPrefix(candidate, p+"/") {
			return "", fmt.Errorf("form slug %q conflicts with reserved route", norm)
		}
	}
	return norm, nil
}

// ValidateFormDefinition checks and normalizes a FormDefinition using exact int64 bounds.
func ValidateFormDefinition(f *FormDefinition) error {
	if f == nil {
		return errors.New("form definition is required")
	}
	slug, err := ValidateFormSlug(f.Slug)
	if err != nil {
		return err
	}
	f.Slug = slug
	f.Title = strings.TrimSpace(f.Title)
	if len(f.Title) == 0 || len(f.Title) > 160 {
		return errors.New("form title must be 1..160 characters")
	}
	if f.Status == "" {
		f.Status = "draft"
	}
	switch f.Status {
	case "draft", "published", "archived":
	default:
		return fmt.Errorf("invalid form status %q", f.Status)
	}
	if strings.TrimSpace(f.SubmitLabel) == "" {
		f.SubmitLabel = "Submit"
	}
	if strings.TrimSpace(f.SuccessMessage) == "" {
		f.SuccessMessage = "Thank you for your submission."
	}
	if strings.TrimSpace(f.HoneypotFieldName) == "" {
		f.HoneypotFieldName = "company_website"
	}
	if !fieldKeyRe.MatchString(f.HoneypotFieldName) {
		return errors.New("honeypot_field_name must match ^[a-z][a-z0-9_]{0,63}$")
	}
	if f.RateLimitPerMin <= 0 {
		f.RateLimitPerMin = 10
	}
	if f.RateLimitPerMin < 1 || f.RateLimitPerMin > 1000 {
		return errors.New("rate_limit_per_min must be between 1 and 1000")
	}
	if f.MinSubmitMs < 0 || f.MinSubmitMs > 60000 {
		return errors.New("min_submit_ms must be between 0 and 60000")
	}
	if f.RedirectURL != "" && !isSafeRedirectURL(f.RedirectURL) {
		return errors.New("redirect_url must be a safe relative path or https:// URL")
	}
	f.RateLimitStr = strconv.FormatInt(f.RateLimitPerMin, 10)
	f.MinSubmitMsStr = strconv.FormatInt(f.MinSubmitMs, 10)
	f.CreatedAtMsStr = strconv.FormatInt(f.CreatedAtMs, 10)
	f.UpdatedAtMsStr = strconv.FormatInt(f.UpdatedAtMs, 10)
	return nil
}

func isSafeRedirectURL(raw string) bool {
	u := strings.TrimSpace(raw)
	if u == "" || strings.ContainsAny(u, "\r\n\\ ") {
		return false
	}
	if strings.HasPrefix(u, "/") && !strings.HasPrefix(u, "//") {
		return true
	}
	parsed, err := url.Parse(u)
	if err != nil {
		return false
	}
	return strings.EqualFold(parsed.Scheme, "https") && parsed.Host != ""
}

// ValidateFieldList checks uniqueness, allowed types, width_cols, and exact int64 ordering.
func ValidateFieldList(fields []FormField) ([]FormField, error) {
	if len(fields) > 50 {
		return nil, errors.New("forms may contain at most 50 fields")
	}
	seen := make(map[string]bool, len(fields))
	out := make([]FormField, len(fields))
	for i, fld := range fields {
		key := strings.ToLower(strings.TrimSpace(fld.FieldKey))
		if !fieldKeyRe.MatchString(key) {
			return nil, fmt.Errorf("invalid field_key %q", fld.FieldKey)
		}
		if seen[key] {
			return nil, fmt.Errorf("duplicate field_key %q", key)
		}
		seen[key] = true

		ftype := strings.ToLower(strings.TrimSpace(fld.FieldType))
		if !allowedFieldTypes[ftype] {
			return nil, fmt.Errorf("unsupported field_type %q", fld.FieldType)
		}
		label := strings.TrimSpace(fld.Label)
		if len(label) == 0 || len(label) > 160 {
			return nil, fmt.Errorf("field %q label must be 1..160 characters", key)
		}
		w := fld.WidthCols
		if w != 6 && w != 12 {
			w = 12
		}
		if (ftype == "select" || ftype == "radio") && len(fld.Options) == 0 {
			return nil, fmt.Errorf("field %q (%s) requires at least one option", key, ftype)
		}
		fld.FieldKey = key
		fld.FieldType = ftype
		fld.Label = label
		fld.WidthCols = w
		fld.WidthStr = strconv.FormatInt(w, 10)
		fld.SortOrder = int64(i)
		fld.SortStr = strconv.FormatInt(int64(i), 10)
		out[i] = fld
	}
	return out, nil
}

// ValidateSubmissionValues validates user-submitted form fields including exact int64 numeric parsing (ADR-025c).
func ValidateSubmissionValues(fields []FormField, raw map[string]any) (map[string]string, error) {
	normalized := make(map[string]string, len(fields))
	for _, fld := range fields {
		v, exists := raw[fld.FieldKey]
		s := ""
		if exists && v != nil {
			switch typed := v.(type) {
			case string:
				s = strings.TrimSpace(typed)
			case bool:
				if typed {
					s = "true"
				} else {
					s = "false"
				}
			case float64:
				s = strconv.FormatInt(int64(typed), 10)
			case int64:
				s = strconv.FormatInt(typed, 10)
			case int:
				s = strconv.Itoa(typed)
			default:
				s = strings.TrimSpace(fmt.Sprintf("%v", typed))
			}
		}

		if fld.IsRequired && (s == "" || (fld.FieldType == "checkbox" && s == "false")) {
			return nil, fmt.Errorf("field %q is required", fld.FieldKey)
		}
		if s == "" {
			normalized[fld.FieldKey] = ""
			continue
		}
		if len(s) > 10000 {
			return nil, fmt.Errorf("field %q exceeds 10000 characters", fld.FieldKey)
		}
		switch fld.FieldType {
		case "email":
			if !emailRe.MatchString(s) {
				return nil, fmt.Errorf("field %q must be a valid email address", fld.FieldKey)
			}
		case "number", "int64":
			parsed, err := strconv.ParseInt(s, 10, 64)
			if err != nil {
				return nil, fmt.Errorf("field %q must be an exact int64 integer", fld.FieldKey)
			}
			s = strconv.FormatInt(parsed, 10)
		case "url":
			u, err := url.Parse(s)
			if err != nil || (!strings.EqualFold(u.Scheme, "http") && !strings.EqualFold(u.Scheme, "https")) || u.Host == "" {
				return nil, fmt.Errorf("field %q must be an http(s) URL", fld.FieldKey)
			}
		case "select", "radio":
			matched := false
			for _, opt := range fld.Options {
				if opt == s {
					matched = true
					break
				}
			}
			if !matched {
				return nil, fmt.Errorf("field %q value %q is not an allowed option", fld.FieldKey, s)
			}
		case "checkbox":
			if s != "true" && s != "false" && s != "1" && s != "0" && s != "on" {
				return nil, fmt.Errorf("field %q must be a boolean checkbox value", fld.FieldKey)
			}
			if s == "1" || s == "on" {
				s = "true"
			} else if s == "0" {
				s = "false"
			}
		}
		normalized[fld.FieldKey] = s
	}
	return normalized, nil
}

// ComputePayloadSHA256 returns the deterministic SHA-256 hex digest of canonical JSON payload bytes.
func ComputePayloadSHA256(payload map[string]string) (string, string, error) {
	b, err := json.Marshal(payload)
	if err != nil {
		return "", "", err
	}
	sum := sha256.Sum256(b)
	return string(b), hex.EncodeToString(sum[:]), nil
}

// EvaluateSpam checks honeypot value and minimum dwell elapsed milliseconds using exact int64 arithmetic.
func EvaluateSpam(honeypotVal string, renderedAtMs int64, submittedAtMs int64, minSubmitMs int64) (isSpam bool, reason string) {
	if strings.TrimSpace(honeypotVal) != "" {
		return true, "honeypot_triggered"
	}
	if minSubmitMs > 0 {
		if renderedAtMs <= 0 || submittedAtMs < renderedAtMs || (submittedAtMs-renderedAtMs) < minSubmitMs {
			return true, "dwell_time_too_fast"
		}
	}
	return false, ""
}

// RenderSemanticFormHTML generates a pure semantic HTML5 <form>/<fieldset> representation (zero <div>, zero inline style="").
func RenderSemanticFormHTML(form FormDefinition, fields []FormField, renderedAtMs int64, dwellSig string) string {
	var b strings.Builder
	action := "/api/forms/" + html.EscapeString(form.Slug) + "/submit"
	b.WriteString(`<form class="cms-public-form" method="post" action="`)
	b.WriteString(action)
	b.WriteString(`" data-form-slug="`)
	b.WriteString(html.EscapeString(form.Slug))
	b.WriteString(`">`)
	b.WriteString(`<fieldset class="cms-form-fieldset">`)
	b.WriteString(`<legend class="cms-form-legend">`)
	b.WriteString(html.EscapeString(form.Title))
	b.WriteString(`</legend>`)
	if strings.TrimSpace(form.Description) != "" {
		b.WriteString(`<p class="cms-form-description">`)
		b.WriteString(html.EscapeString(form.Description))
		b.WriteString(`</p>`)
	}
	b.WriteString(`<input type="hidden" name="_gl_ts" value="`)
	b.WriteString(strconv.FormatInt(renderedAtMs, 10))
	b.WriteString(`">`)
	b.WriteString(`<input type="hidden" name="_gl_sig" value="`)
	b.WriteString(html.EscapeString(dwellSig))
	b.WriteString(`">`)

	hpName := form.HoneypotFieldName
	if hpName == "" {
		hpName = "company_website"
	}
	b.WriteString(`<p class="cms-hp-trap" aria-hidden="true">`)
	b.WriteString(`<label for="hp_`)
	b.WriteString(html.EscapeString(hpName))
	b.WriteString(`">Leave blank</label>`)
	b.WriteString(`<input type="text" id="hp_`)
	b.WriteString(html.EscapeString(hpName))
	b.WriteString(`" name="`)
	b.WriteString(html.EscapeString(hpName))
	b.WriteString(`" tabindex="-1" autocomplete="off" value="">`)
	b.WriteString(`</p>`)

	for _, fld := range fields {
		fid := "cf_" + html.EscapeString(form.Slug) + "_" + html.EscapeString(fld.FieldKey)
		wClass := "cms-form-field cms-col-12"
		if fld.WidthCols == 6 {
			wClass = "cms-form-field cms-col-6"
		}
		if fld.FieldType == "hidden" {
			b.WriteString(`<input type="hidden" id="`)
			b.WriteString(fid)
			b.WriteString(`" name="`)
			b.WriteString(html.EscapeString(fld.FieldKey))
			b.WriteString(`" value="">`)
			continue
		}

		b.WriteString(`<p class="`)
		b.WriteString(wClass)
		b.WriteString(`">`)
		if fld.FieldType == "radio" {
			b.WriteString(`<span class="cms-form-label" id="`)
			b.WriteString(fid)
			b.WriteString(`_lbl">`)
			b.WriteString(html.EscapeString(fld.Label))
			b.WriteString(`</span>`)
			for idx, opt := range fld.Options {
				rid := fid + "_" + strconv.Itoa(idx)
				b.WriteString(`<label class="cms-radio-option" for="`)
				b.WriteString(rid)
				b.WriteString(`"><input type="radio" id="`)
				b.WriteString(rid)
				b.WriteString(`" name="`)
				b.WriteString(html.EscapeString(fld.FieldKey))
				b.WriteString(`" value="`)
				b.WriteString(html.EscapeString(opt))
				b.WriteString(`"`)
				if fld.IsRequired && idx == 0 {
					b.WriteString(` required`)
				}
				b.WriteString(`> `)
				b.WriteString(html.EscapeString(opt))
				b.WriteString(`</label>`)
			}
		} else if fld.FieldType == "checkbox" {
			b.WriteString(`<label class="cms-checkbox-option" for="`)
			b.WriteString(fid)
			b.WriteString(`"><input type="checkbox" id="`)
			b.WriteString(fid)
			b.WriteString(`" name="`)
			b.WriteString(html.EscapeString(fld.FieldKey))
			b.WriteString(`" value="true"`)
			if fld.IsRequired {
				b.WriteString(` required`)
			}
			b.WriteString(`> `)
			b.WriteString(html.EscapeString(fld.Label))
			b.WriteString(`</label>`)
		} else {
			b.WriteString(`<label class="cms-form-label" for="`)
			b.WriteString(fid)
			b.WriteString(`">`)
			b.WriteString(html.EscapeString(fld.Label))
			if fld.IsRequired {
				b.WriteString(` <abbr title="required">*</abbr>`)
			}
			b.WriteString(`</label>`)

			helpAttr := ""
			if strings.TrimSpace(fld.HelpText) != "" {
				helpAttr = ` aria-describedby="` + fid + `_help"`
			}

			switch fld.FieldType {
			case "textarea":
				b.WriteString(`<textarea id="`)
				b.WriteString(fid)
				b.WriteString(`" name="`)
				b.WriteString(html.EscapeString(fld.FieldKey))
				b.WriteString(`" placeholder="`)
				b.WriteString(html.EscapeString(fld.Placeholder))
				b.WriteString(`"`)
				b.WriteString(helpAttr)
				if fld.IsRequired {
					b.WriteString(` required`)
				}
				b.WriteString(`></textarea>`)
			case "select":
				b.WriteString(`<select id="`)
				b.WriteString(fid)
				b.WriteString(`" name="`)
				b.WriteString(html.EscapeString(fld.FieldKey))
				b.WriteString(`"`)
				b.WriteString(helpAttr)
				if fld.IsRequired {
					b.WriteString(` required`)
				}
				b.WriteString(`>`)
				for _, opt := range fld.Options {
					b.WriteString(`<option value="`)
					b.WriteString(html.EscapeString(opt))
					b.WriteString(`">`)
					b.WriteString(html.EscapeString(opt))
					b.WriteString(`</option>`)
				}
				b.WriteString(`</select>`)
			default:
				inputType := fld.FieldType
				inputMode := ""
				if fld.FieldType == "int64" || fld.FieldType == "number" {
					inputType = "number"
					inputMode = ` inputmode="numeric" step="1"`
				}
				b.WriteString(`<input type="`)
				b.WriteString(html.EscapeString(inputType))
				b.WriteString(`" id="`)
				b.WriteString(fid)
				b.WriteString(`" name="`)
				b.WriteString(html.EscapeString(fld.FieldKey))
				b.WriteString(`" placeholder="`)
				b.WriteString(html.EscapeString(fld.Placeholder))
				b.WriteString(`"`)
				b.WriteString(inputMode)
				b.WriteString(helpAttr)
				if fld.IsRequired {
					b.WriteString(` required`)
				}
				b.WriteString(`>`)
			}
		}

		if strings.TrimSpace(fld.HelpText) != "" {
			b.WriteString(`<small id="`)
			b.WriteString(fid)
			b.WriteString(`_help" class="cms-form-help">`)
			b.WriteString(html.EscapeString(fld.HelpText))
			b.WriteString(`</small>`)
		}
		b.WriteString(`</p>`)
	}

	b.WriteString(`<p class="cms-form-actions"><button type="submit" class="cms-btn-primary">`)
	b.WriteString(html.EscapeString(form.SubmitLabel))
	b.WriteString(`</button></p>`)
	b.WriteString(`</fieldset></form>`)
	return b.String()
}

// SanitizeCSVCell neutralizes spreadsheet formula-injection prefixes (=, +, -, @, \t, \r).
func SanitizeCSVCell(raw string) string {
	if raw == "" {
		return ""
	}
	switch raw[0] {
	case '=', '+', '-', '@', '\t', '\r':
		return "'" + raw
	}
	return raw
}

// ExportSubmissionsCSV writes RFC 4180 CSV bytes with formula-injection protection.
func ExportSubmissionsCSV(fields []FormField, subs []SubmissionRecord) ([]byte, error) {
	var buf bytes.Buffer
	w := csv.NewWriter(&buf)

	headers := []string{"submission_id", "status", "webhook_status", "webhook_http_code", "webhook_attempts", "created_at_ms", "payload_sha256"}
	for _, fld := range fields {
		headers = append(headers, SanitizeCSVCell(fld.FieldKey))
	}
	if err := w.Write(headers); err != nil {
		return nil, err
	}

	for _, sub := range subs {
		row := []string{
			SanitizeCSVCell(sub.ID),
			SanitizeCSVCell(sub.Status),
			SanitizeCSVCell(sub.WebhookStatus),
			strconv.FormatInt(sub.WebhookHTTPCode, 10),
			strconv.FormatInt(sub.WebhookAttempts, 10),
			strconv.FormatInt(sub.CreatedAtMs, 10),
			SanitizeCSVCell(sub.PayloadSHA256),
		}
		for _, fld := range fields {
			row = append(row, SanitizeCSVCell(sub.Payload[fld.FieldKey]))
		}
		if err := w.Write(row); err != nil {
			return nil, err
		}
	}
	w.Flush()
	if err := w.Error(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// PostgresInsertFormSQL returns the parameterized pgx/v5 $1..$N SQL for inserting a form.
func PostgresInsertFormSQL() string {
	return `INSERT INTO cms_forms (id, slug, title, description, status, submit_label, success_message, redirect_url, honeypot_field_name, rate_limit_per_min, min_submit_ms, webhook_url, webhook_secret_enc, webhook_enabled, created_by, created_at_ms, updated_at_ms) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`
}

// InsertFormSQLite inserts a validated FormDefinition into SQLite using parameterized bindings.
func InsertFormSQLite(ctx context.Context, db *sql.DB, f FormDefinition) error {
	if err := ValidateFormDefinition(&f); err != nil {
		return err
	}
	whEnabled := int64(0)
	if f.WebhookEnabled {
		whEnabled = 1
	}
	_, err := db.ExecContext(ctx,
		`INSERT INTO cms_forms (id, slug, title, description, status, submit_label, success_message, redirect_url, honeypot_field_name, rate_limit_per_min, min_submit_ms, webhook_url, webhook_secret_enc, webhook_enabled, created_by, created_at_ms, updated_at_ms) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		f.ID, f.Slug, f.Title, f.Description, f.Status, f.SubmitLabel, f.SuccessMessage, f.RedirectURL, f.HoneypotFieldName, f.RateLimitPerMin, f.MinSubmitMs, f.WebhookURL, "", whEnabled, "system", f.CreatedAtMs, f.UpdatedAtMs,
	)
	return err
}
