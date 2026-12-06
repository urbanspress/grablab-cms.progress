// What this file does: Implements Milestone 5D 301/302 URL redirect validation, Depth-First Search (DFS) cycle detection, and bounded 404 path/referrer normalization.
// What happens if deleted: Pure-Go DFS redirect loop protection and 404 path sanitization for Milestone 5D fail.

package navigation

import (
	"errors"
	"net/url"
	"strconv"
	"strings"
)

const (
	MaxNotFoundLogRows  = 10000
	MaxPathLength       = 255
	MaxTargetPathLength = 512
)

var (
	ErrRedirectSelfLoop     = errors.New("self-loop redirect is forbidden")
	ErrRedirectCycle        = errors.New("circular redirect chain detected by DFS")
	ErrReservedSourcePath   = errors.New("source_path cannot use a reserved system prefix")
	ErrReservedTargetPath   = errors.New("target_path cannot target a reserved system prefix")
	ErrInvalidRedirectPath  = errors.New("invalid redirect path")
	ErrInvalidStatusCode    = errors.New("redirect status_code must be 301 or 302")
	ErrPublishedPathCollision = errors.New("source_path collides with a published entry")
)

// RedirectRule models a cms_redirects row with ADR-025c base-10 wire strings.
type RedirectRule struct {
	ID           string `json:"id"`
	SourcePath   string `json:"source_path"`
	TargetPath   string `json:"target_path"`
	StatusCode   int64  `json:"status_code"`
	StatusCodeStr string `json:"status_code_str"`
	IsActive     bool   `json:"is_active"`
	HitCount     int64  `json:"hit_count"`
	HitCountStr  string `json:"hit_count_str"`
	Notes        string `json:"notes"`
	CreatedBy    *int64 `json:"created_by,omitempty"`
	CreatedAtMs  int64  `json:"created_at_ms"`
	CreatedAtStr string `json:"created_at_ms_str"`
	UpdatedAtMs  int64  `json:"updated_at_ms"`
	UpdatedAtStr string `json:"updated_at_ms_str"`
	LastHitAtMs  int64  `json:"last_hit_at_ms"`
	LastHitAtStr string `json:"last_hit_at_ms_str"`
}

// NotFoundLog models a cms_not_found_logs row with ADR-025c base-10 wire strings.
type NotFoundLog struct {
	ID                 string  `json:"id"`
	RequestPath        string  `json:"request_path"`
	HitCount           int64   `json:"hit_count"`
	HitCountStr        string  `json:"hit_count_str"`
	LastReferrer       string  `json:"last_referrer"`
	ResolvedRedirectID *string `json:"resolved_redirect_id,omitempty"`
	FirstSeenAtMs      int64   `json:"first_seen_at_ms"`
	FirstSeenAtStr     string  `json:"first_seen_at_ms_str"`
	LastSeenAtMs       int64   `json:"last_seen_at_ms"`
	LastSeenAtStr      string  `json:"last_seen_at_ms_str"`
}

// RedirectEdge represents a directed edge in the redirect graph for DFS cycle detection.
type RedirectEdge struct {
	ID         string
	SourcePath string
	TargetPath string
	IsActive   bool
}

// NormalizePath strips query strings/fragments, collapses duplicate slashes, ensures leading '/', and trims trailing '/'.
func NormalizePath(raw string) string {
	s := strings.TrimSpace(raw)
	if s == "" {
		return "/"
	}
	if idx := strings.IndexAny(s, "?#"); idx >= 0 {
		s = s[:idx]
	}
	s = strings.ToLower(strings.TrimSpace(s))
	if s == "" {
		return "/"
	}
	if !strings.HasPrefix(s, "/") {
		s = "/" + s
	}
	for strings.Contains(s, "//") {
		s = strings.ReplaceAll(s, "//", "/")
	}
	if len(s) > 1 {
		s = strings.TrimRight(s, "/")
		if s == "" {
			s = "/"
		}
	}
	return s
}

// ValidateSourcePath validates a local redirect source_path (<= 255 chars, non-root, non-reserved).
func ValidateSourcePath(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", ErrInvalidRedirectPath
	}
	for _, bad := range []string{"\r", "\n", "\x00", "\\", ".."} {
		if strings.Contains(trimmed, bad) {
			return "", ErrInvalidRedirectPath
		}
	}
	if strings.HasPrefix(trimmed, "http://") || strings.HasPrefix(trimmed, "https://") {
		return "", ErrInvalidRedirectPath
	}
	norm := NormalizePath(trimmed)
	if norm == "/" || len(norm) > MaxPathLength {
		return "", ErrInvalidRedirectPath
	}
	if IsReservedPrefix(norm) {
		return "", ErrReservedSourcePath
	}
	return norm, nil
}

// ValidateRedirectTarget validates relative `/path` or public `http(s)://` redirect targets.
func ValidateRedirectTarget(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || len(trimmed) > MaxTargetPathLength {
		return "", ErrInvalidRedirectPath
	}
	for _, bad := range []string{"\r", "\n", "\x00", "\\"} {
		if strings.Contains(trimmed, bad) {
			return "", ErrInvalidRedirectPath
		}
	}
	if strings.HasPrefix(trimmed, "//") {
		return "", ErrInvalidRedirectPath
	}
	if strings.HasPrefix(trimmed, "/") {
		if strings.Contains(trimmed, "..") {
			return "", ErrInvalidRedirectPath
		}
		norm := NormalizePath(trimmed)
		if IsReservedPrefix(norm) {
			return "", ErrReservedTargetPath
		}
		return norm, nil
	}
	parsed, err := url.Parse(trimmed)
	if err != nil {
		return "", ErrInvalidRedirectPath
	}
	scheme := strings.ToLower(strings.TrimSpace(parsed.Scheme))
	if scheme != "http" && scheme != "https" {
		return "", ErrInvalidRedirectPath
	}
	if strings.TrimSpace(parsed.Host) == "" {
		return "", ErrInvalidRedirectPath
	}
	return trimmed, nil
}

// IsReservedPrefix blocks system, API, admin, and infrastructure paths from redirect rules.
func IsReservedPrefix(normPath string) bool {
	p := NormalizePath(normPath)
	prefixes := []string{
		"/admin",
		"/api",
		"/static",
		"/downloads",
		"/media",
		"/_health",
		"/_ready",
		"/setup",
		"/login",
		"/logout",
		"/sitemap.xml",
		"/sitemap-index.xml",
		"/robots.txt",
	}
	for _, pref := range prefixes {
		if p == pref || strings.HasPrefix(p, pref+"/") {
			return true
		}
	}
	if strings.HasPrefix(p, "/sitemap-") && strings.HasSuffix(p, ".xml") {
		return true
	}
	return false
}

// ValidateStatusCode enforces strict 301 or 302 redirect codes.
func ValidateStatusCode(code int64) (int64, error) {
	if code == 301 || code == 302 {
		return code, nil
	}
	return 0, ErrInvalidStatusCode
}

// SanitizeReferrer strips query strings, fragments, and unsafe characters from Referer headers.
func SanitizeReferrer(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	for _, bad := range []string{"\r", "\n", "\x00"} {
		trimmed = strings.ReplaceAll(trimmed, bad, "")
	}
	if strings.HasPrefix(trimmed, "/") && !strings.HasPrefix(trimmed, "//") {
		norm := NormalizePath(trimmed)
		if len(norm) > MaxPathLength {
			return norm[:MaxPathLength]
		}
		return norm
	}
	u, err := url.Parse(trimmed)
	if err != nil {
		return ""
	}
	scheme := strings.ToLower(u.Scheme)
	if (scheme != "http" && scheme != "https") || strings.TrimSpace(u.Host) == "" {
		return ""
	}
	clean := scheme + "://" + u.Host + u.EscapedPath()
	if len(clean) > MaxPathLength {
		return clean[:MaxPathLength]
	}
	return clean
}

// SanitizeNotFoundPath normalizes a 404 request path (query stripped, <= 255 chars).
func SanitizeNotFoundPath(raw string) string {
	norm := NormalizePath(raw)
	if len(norm) > MaxPathLength {
		norm = norm[:MaxPathLength]
	}
	return norm
}

// DetectRedirectCycleDFS builds a directed adjacency graph of all active redirect edges
// (cms_redirects + slug_history) with the candidate edge applied and rejects self-loops or any cycle reachable from candidateSource/candidateTarget.
func DetectRedirectCycleDFS(candidateID string, candidateSource string, candidateTarget string, existing []RedirectEdge) error {
	src := NormalizePath(candidateSource)
	var tgt string
	if strings.HasPrefix(strings.TrimSpace(candidateTarget), "/") {
		tgt = NormalizePath(candidateTarget)
	} else {
		// External URL cannot cycle back to a local path in the redirect table.
		return nil
	}

	if src == tgt {
		return ErrRedirectSelfLoop
	}

	adj := make(map[string][]string, len(existing)+1)
	for _, edge := range existing {
		if !edge.IsActive {
			continue
		}
		if candidateID != "" && edge.ID == candidateID {
			continue
		}
		es := NormalizePath(edge.SourcePath)
		et := strings.TrimSpace(edge.TargetPath)
		if !strings.HasPrefix(et, "/") {
			continue
		}
		etNorm := NormalizePath(et)
		if es == src {
			continue
		}
		adj[es] = append(adj[es], etNorm)
	}
	adj[src] = append(adj[src], tgt)

	// Standard 3-color DFS (0 = unvisited, 1 = visiting/gray, 2 = visited/black) starting from src
	// and across all nodes to reject both direct back-edges to src and any cycle triggered along the chain.
	color := make(map[string]int, len(adj)+1)
	var dfs func(node string) bool
	dfs = func(node string) bool {
		color[node] = 1
		for _, nxt := range adj[node] {
			if color[nxt] == 1 {
				return true
			}
			if color[nxt] == 0 {
				if dfs(nxt) {
					return true
				}
			}
		}
		color[node] = 2
		return false
	}

	if dfs(src) {
		return ErrRedirectCycle
	}
	return nil
}

// ResolveRedirectMatch applies Milestone 5D precedence: active cms_redirects before automatic slug_history.
func ResolveRedirectMatch(reqPath string, rules []RedirectRule, slugHistory map[string]string) (target string, statusCode int64, ruleID string, matched bool) {
	norm := NormalizePath(reqPath)
	for _, r := range rules {
		if !r.IsActive {
			continue
		}
		if NormalizePath(r.SourcePath) == norm {
			if strings.HasPrefix(r.TargetPath, "/") && NormalizePath(r.TargetPath) == norm {
				continue
			}
			if strings.HasPrefix(r.TargetPath, "/") && IsReservedPrefix(r.TargetPath) {
				continue
			}
			return r.TargetPath, r.StatusCode, r.ID, true
		}
	}
	if histTarget, ok := slugHistory[norm]; ok && histTarget != "" {
		if NormalizePath(histTarget) != norm && !IsReservedPrefix(histTarget) {
			return histTarget, 301, "", true
		}
	}
	return "", 0, "", false
}

func formatRedirectWire(r RedirectRule) RedirectRule {
	r.StatusCodeStr = strconv.FormatInt(r.StatusCode, 10)
	r.HitCountStr = strconv.FormatInt(r.HitCount, 10)
	r.CreatedAtStr = strconv.FormatInt(r.CreatedAtMs, 10)
	r.UpdatedAtStr = strconv.FormatInt(r.UpdatedAtMs, 10)
	r.LastHitAtStr = strconv.FormatInt(r.LastHitAtMs, 10)
	return r
}

func formatNotFoundWire(nf NotFoundLog) NotFoundLog {
	nf.HitCountStr = strconv.FormatInt(nf.HitCount, 10)
	nf.FirstSeenAtStr = strconv.FormatInt(nf.FirstSeenAtMs, 10)
	nf.LastSeenAtStr = strconv.FormatInt(nf.LastSeenAtMs, 10)
	return nf
}
