// What this file does: Implements Milestone 5E 1-Click Safe GrabLab System Updater with GRAB-E402 SSRF protection, constant-time SHA256SUMS.txt verification, and pre-update SHA-256 + .down.sql snapshot/rollback.
// What happens if deleted: /admin/updates cannot verify GitHub release checksums or restore pre-update snapshots safely.

package seo

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
)

const (
	DefaultStableRepo = "urbanspress/grablab-cms.stable"
	MaxUpdateBytes    = 64 * 1024 * 1024 // 64 MiB safety cap
)

var allowedGitHubUpdateHosts = map[string]bool{
	"api.github.com":                     true,
	"github.com":                         true,
	"objects.githubusercontent.com":      true,
	"release-assets.githubusercontent.com": true,
}

// SystemUpdateRecord models a cms_system_updates row with ADR-025c base-10 wire strings.
type SystemUpdateRecord struct {
	ID                   string `json:"id"`
	ReleaseTag           string `json:"release_tag"`
	SourceRepo           string `json:"source_repo"`
	ReleaseURL           string `json:"release_url"`
	BundleURL            string `json:"bundle_url"`
	ChecksumsURL         string `json:"checksums_url"`
	ExpectedSHA256       string `json:"expected_sha256"`
	VerifiedSHA256       string `json:"verified_sha256"`
	SnapshotID           string `json:"snapshot_id"`
	SnapshotSHA256       string `json:"snapshot_sha256"`
	SnapshotManifestJSON string `json:"snapshot_manifest_json"`
	DownSQLPathsJSON     string `json:"down_sql_paths_json"`
	Status               string `json:"status"`
	ErrorMessage         string `json:"error_message"`
	CreatedBy            *int64 `json:"created_by,omitempty"`
	CreatedAtMs          int64  `json:"created_at_ms"`
	CreatedAtStr         string `json:"created_at_ms_str"`
	AppliedAtMs          int64  `json:"applied_at_ms"`
	AppliedAtStr         string `json:"applied_at_ms_str"`
	RolledBackAtMs       int64  `json:"rolled_back_at_ms"`
	RolledBackAtStr      string `json:"rolled_back_at_ms_str"`
	UpdatedAtMs          int64  `json:"updated_at_ms"`
	UpdatedAtStr         string `json:"updated_at_ms_str"`
}

// ReleaseCheckResult describes a parsed release + checksums manifest from urbanspress/grablab-cms.stable.
type ReleaseCheckResult struct {
	ReleaseTag     string            `json:"release_tag"`
	SourceRepo     string            `json:"source_repo"`
	ReleaseURL     string            `json:"release_url"`
	BundleName     string            `json:"bundle_name"`
	BundleURL      string            `json:"bundle_url"`
	ChecksumsURL   string            `json:"checksums_url"`
	ExpectedSHA256 string            `json:"expected_sha256"`
	Checksums      map[string]string `json:"checksums"`
}

// SnapshotManifest captures pre-update state before applying a GrabLab release.
type SnapshotManifest struct {
	SnapshotID       string            `json:"snapshot_id"`
	CreatedAtMs      int64             `json:"created_at_ms"`
	CreatedAtStr     string            `json:"created_at_ms_str"`
	SchemaVersion    int64             `json:"schema_version"`
	SchemaVersionStr string            `json:"schema_version_str"`
	ActiveTheme      string            `json:"active_theme"`
	AppDigestSHA256  string            `json:"app_digest_sha256"`
	SettingsSnapshot map[string]string `json:"settings_snapshot"`
	DownSQLPaths     []string          `json:"down_sql_paths"`
}

// ValidateUpdateOrigin enforces GRAB-E402 SSRF protection: allowlisted GitHub HTTPS hosts only (or loopback only when allowLoopbackTest is true).
func ValidateUpdateOrigin(rawURL string, allowLoopbackTest bool) (string, error) {
	u := strings.TrimSpace(rawURL)
	if u == "" {
		return "", errors.New("GRAB-E402: update URL is empty")
	}
	if strings.ContainsAny(u, " \t\r\n\\") {
		return "", errors.New("GRAB-E402: update URL contains forbidden whitespace or backslash")
	}
	parsed, err := url.Parse(u)
	if err != nil {
		return "", fmt.Errorf("GRAB-E402: invalid update URL: %w", err)
	}
	if parsed.User != nil {
		return "", errors.New("GRAB-E402: update URL must not contain userinfo")
	}
	scheme := strings.ToLower(parsed.Scheme)
	host := strings.ToLower(parsed.Hostname())
	if host == "" {
		return "", errors.New("GRAB-E402: update URL requires a host")
	}
	isLoopback := host == "127.0.0.1" || host == "localhost" || host == "::1"
	if allowLoopbackTest && isLoopback && (scheme == "http" || scheme == "https") {
		return u, nil
	}
	if scheme != "https" {
		return "", errors.New("GRAB-E402: update URL must use https://")
	}
	if ip := net.ParseIP(host); ip != nil {
		return "", fmt.Errorf("GRAB-E402: raw IP hosts are forbidden (%s)", host)
	}
	if !allowedGitHubUpdateHosts[host] {
		return "", fmt.Errorf("GRAB-E402: host %q is not in the GitHub release allowlist", host)
	}
	return u, nil
}

// ParseSHA256SUMS parses standard sha256sum output (`<64-hex>  <filename>`) into a filename->hex map.
func ParseSHA256SUMS(raw string) (map[string]string, error) {
	out := make(map[string]string)
	for _, line := range strings.Split(strings.ReplaceAll(raw, "\r\n", "\n"), "\n") {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || strings.HasPrefix(trimmed, "#") {
			continue
		}
		fields := strings.Fields(trimmed)
		if len(fields) < 2 {
			continue
		}
		digest := strings.ToLower(strings.TrimSpace(fields[0]))
		name := strings.TrimPrefix(strings.TrimSpace(fields[len(fields)-1]), "*")
		if len(digest) != 64 || !isLowerHex(digest) {
			return nil, fmt.Errorf("invalid SHA-256 digest in SHA256SUMS.txt: %q", digest)
		}
		out[name] = digest
	}
	if len(out) == 0 {
		return nil, errors.New("SHA256SUMS.txt contained zero valid checksums")
	}
	return out, nil
}

func isLowerHex(s string) bool {
	for _, r := range s {
		if !((r >= '0' && r <= '9') || (r >= 'a' && r <= 'f')) {
			return false
		}
	}
	return true
}

// VerifySHA256ConstantTime verifies a payload's SHA-256 digest using constant-time comparison.
func VerifySHA256ConstantTime(data []byte, expectedHex string) (string, bool) {
	sum := sha256.Sum256(data)
	actual := hex.EncodeToString(sum[:])
	exp := strings.ToLower(strings.TrimSpace(expectedHex))
	if len(exp) != 64 {
		return actual, false
	}
	ok := subtle.ConstantTimeCompare([]byte(actual), []byte(exp)) == 1
	return actual, ok
}

// FetchLatestRelease queries GitHub Releases latest endpoint (or mock test endpoint) and parses SHA256SUMS.txt.
func FetchLatestRelease(ctx context.Context, client *http.Client, apiURL string, allowLoopbackTest bool) (*ReleaseCheckResult, error) {
	cleanAPI, err := ValidateUpdateOrigin(apiURL, allowLoopbackTest)
	if err != nil {
		return nil, err
	}
	if client == nil {
		client = http.DefaultClient
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, cleanAPI, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "GrabLab-CMS-Updater/1.12.0")

	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("release check returned HTTP %d", resp.StatusCode)
	}
	bodyBytes, err := io.ReadAll(io.LimitReader(resp.Body, 2*1024*1024))
	if err != nil {
		return nil, err
	}

	var rel struct {
		TagName string `json:"tag_name"`
		HTMLURL string `json:"html_url"`
		Assets  []struct {
			Name               string `json:"name"`
			BrowserDownloadURL string `json:"browser_download_url"`
		} `json:"assets"`
	}
	if err := json.Unmarshal(bodyBytes, &rel); err != nil {
		return nil, err
	}
	if strings.TrimSpace(rel.TagName) == "" {
		return nil, errors.New("release response missing tag_name")
	}

	var bundleName, bundleURL, checksumsURL string
	for _, a := range rel.Assets {
		lower := strings.ToLower(strings.TrimSpace(a.Name))
		if lower == "sha256sums.txt" {
			checksumsURL = a.BrowserDownloadURL
		} else if strings.HasSuffix(lower, ".zip") || strings.HasSuffix(lower, ".tar.gz") {
			if bundleURL == "" {
				bundleName = a.Name
				bundleURL = a.BrowserDownloadURL
			}
		}
	}
	if checksumsURL == "" {
		return nil, errors.New("release missing SHA256SUMS.txt asset")
	}
	cleanSumURL, err := ValidateUpdateOrigin(checksumsURL, allowLoopbackTest)
	if err != nil {
		return nil, err
	}
	if bundleURL != "" {
		if _, berr := ValidateUpdateOrigin(bundleURL, allowLoopbackTest); berr != nil {
			return nil, berr
		}
	}

	sumReq, err := http.NewRequestWithContext(ctx, http.MethodGet, cleanSumURL, nil)
	if err != nil {
		return nil, err
	}
	sumReq.Header.Set("User-Agent", "GrabLab-CMS-Updater/1.12.0")
	sumResp, err := client.Do(sumReq)
	if err != nil {
		return nil, err
	}
	defer sumResp.Body.Close()
	if sumResp.StatusCode < 200 || sumResp.StatusCode >= 300 {
		return nil, fmt.Errorf("SHA256SUMS.txt fetch returned HTTP %d", sumResp.StatusCode)
	}
	sumBytes, err := io.ReadAll(io.LimitReader(sumResp.Body, 512*1024))
	if err != nil {
		return nil, err
	}
	sums, err := ParseSHA256SUMS(string(sumBytes))
	if err != nil {
		return nil, err
	}

	expectedSHA := ""
	if bundleName != "" {
		expectedSHA = sums[bundleName]
	}
	if expectedSHA == "" {
		for _, v := range sums {
			expectedSHA = v
			break
		}
	}
	return &ReleaseCheckResult{
		ReleaseTag:     strings.TrimSpace(rel.TagName),
		SourceRepo:     DefaultStableRepo,
		ReleaseURL:     rel.HTMLURL,
		BundleName:     bundleName,
		BundleURL:      bundleURL,
		ChecksumsURL:   cleanSumURL,
		ExpectedSHA256: expectedSHA,
		Checksums:      sums,
	}, nil
}

// VerifyAndStageBundle downloads an allowlisted release bundle and enforces constant-time SHA-256 parity.
func VerifyAndStageBundle(ctx context.Context, client *http.Client, bundleURL string, expectedSHA256 string, allowLoopbackTest bool) (string, int64, error) {
	cleanURL, err := ValidateUpdateOrigin(bundleURL, allowLoopbackTest)
	if err != nil {
		return "", 0, err
	}
	if client == nil {
		client = http.DefaultClient
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, cleanURL, nil)
	if err != nil {
		return "", 0, err
	}
	req.Header.Set("User-Agent", "GrabLab-CMS-Updater/1.12.0")
	resp, err := client.Do(req)
	if err != nil {
		return "", 0, err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", 0, fmt.Errorf("bundle download returned HTTP %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, MaxUpdateBytes+1))
	if err != nil {
		return "", 0, err
	}
	if int64(len(data)) > MaxUpdateBytes {
		return "", 0, errors.New("update bundle exceeds 64 MiB safety limit")
	}
	actual, ok := VerifySHA256ConstantTime(data, expectedSHA256)
	if !ok {
		return actual, int64(len(data)), fmt.Errorf("SHA-256 verification failed: expected %s got %s", expectedSHA256, actual)
	}
	return actual, int64(len(data)), nil
}

// CreatePreUpdateSnapshot generates a deterministic pre-update backup snapshot manifest + SHA-256 digest.
func CreatePreUpdateSnapshot(
	snapshotID string,
	schemaVersion int64,
	settings map[string]string,
	activeTheme string,
	appDigestSHA256 string,
	downSQLPaths []string,
	nowMs int64,
) (SnapshotManifest, string, string, error) {
	if strings.TrimSpace(snapshotID) == "" {
		return SnapshotManifest{}, "", "", errors.New("snapshot_id is required")
	}
	manifest := SnapshotManifest{
		SnapshotID:       snapshotID,
		CreatedAtMs:      nowMs,
		CreatedAtStr:     strconv.FormatInt(nowMs, 10),
		SchemaVersion:    schemaVersion,
		SchemaVersionStr: strconv.FormatInt(schemaVersion, 10),
		ActiveTheme:      activeTheme,
		AppDigestSHA256:  appDigestSHA256,
		SettingsSnapshot: settings,
		DownSQLPaths:     downSQLPaths,
	}
	raw, err := json.Marshal(manifest)
	if err != nil {
		return SnapshotManifest{}, "", "", err
	}
	sum := sha256.Sum256(raw)
	return manifest, string(raw), hex.EncodeToString(sum[:]), nil
}
