// What this file does: Implements GRAB-E402 SSRF-safe webhook URL validation, RFC 2104 HMAC-SHA256 signing/verification, and 3x exponential backoff retry delivery for Milestone 5A forms.
// What happens if deleted: Pure-Go SSRF checks, HMAC-SHA256 signature verification, and 3x exponential backoff webhook tests stop working.

package forms

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

const MaxWebhookRetries = 3

// WebhookResult captures deterministic delivery outcome and exact int64 retry telemetry.
type WebhookResult struct {
	Status      string `json:"webhook_status"`
	HTTPCode    int64  `json:"webhook_http_code"`
	HTTPCodeStr string `json:"webhook_http_code_str"`
	Attempts    int64  `json:"webhook_attempts"`
	AttemptsStr string `json:"webhook_attempts_str"`
	LastError   string `json:"webhook_last_error"`
	Signature   string `json:"signature"`
}

// ValidateWebhookURL enforces GRAB-E402 SSRF protection: HTTPS public hosts only unless allowLoopbackTest is true.
func ValidateWebhookURL(raw string, allowLoopbackTest bool) (string, error) {
	u := strings.TrimSpace(raw)
	if u == "" {
		return "", nil
	}
	if strings.ContainsAny(u, " \t\r\n\\") {
		return "", errors.New("GRAB-E402: webhook_url contains forbidden whitespace or backslash")
	}
	parsed, err := url.Parse(u)
	if err != nil {
		return "", fmt.Errorf("GRAB-E402: invalid webhook_url: %w", err)
	}
	if parsed.User != nil {
		return "", errors.New("GRAB-E402: webhook_url must not contain userinfo")
	}
	scheme := strings.ToLower(parsed.Scheme)
	host := strings.ToLower(parsed.Hostname())
	if host == "" {
		return "", errors.New("GRAB-E402: webhook_url requires a host")
	}

	isLoopbackHost := host == "127.0.0.1" || host == "localhost" || host == "::1"
	if allowLoopbackTest && isLoopbackHost && (scheme == "http" || scheme == "https") {
		return u, nil
	}
	if scheme != "https" {
		return "", errors.New("GRAB-E402: webhook_url must use https://")
	}
	if isBlockedHostOrIP(host) {
		return "", fmt.Errorf("GRAB-E402: blocked private or metadata webhook host %q", host)
	}
	return u, nil
}

func isBlockedHostOrIP(host string) bool {
	if host == "localhost" || strings.HasSuffix(host, ".local") || strings.HasSuffix(host, ".internal") {
		return true
	}
	ip := net.ParseIP(host)
	if ip == nil {
		return false
	}
	return ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsMulticast() || ip.IsUnspecified()
}

// SignWebhookHMAC computes standard RFC 2104 HMAC-SHA256 over "<ts>.<body>" and returns "sha256=<hex>".
func SignWebhookHMAC(secret string, timestampMs int64, body []byte) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(strconv.FormatInt(timestampMs, 10)))
	mac.Write([]byte("."))
	mac.Write(body)
	return "sha256=" + hex.EncodeToString(mac.Sum(nil))
}

// VerifyWebhookHMAC verifies an incoming X-GrabLab-Signature in constant time.
func VerifyWebhookHMAC(secret string, timestampMs int64, body []byte, headerVal string) bool {
	expected := SignWebhookHMAC(secret, timestampMs, body)
	return hmac.Equal([]byte(expected), []byte(strings.TrimSpace(headerVal)))
}

// DeliverWithRetry delivers an HMAC-SHA256 signed webhook with up to 3 automatic exponential-backoff retries.
func DeliverWithRetry(
	ctx context.Context,
	client *http.Client,
	targetURL string,
	secret string,
	deliveryID string,
	timestampMs int64,
	payloadJSON []byte,
	allowLoopbackTest bool,
	sleepFn func(time.Duration),
) WebhookResult {
	cleanedURL, err := ValidateWebhookURL(targetURL, allowLoopbackTest)
	if err != nil || cleanedURL == "" {
		msg := "empty webhook URL"
		if err != nil {
			msg = err.Error()
		}
		return WebhookResult{
			Status:      "failed",
			HTTPCode:    0,
			HTTPCodeStr: "0",
			Attempts:    0,
			AttemptsStr: "0",
			LastError:   msg,
		}
	}

	if client == nil {
		client = &http.Client{
			Timeout: 5 * time.Second,
			CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
				return errors.New("GRAB-E402: webhook redirects are forbidden")
			},
		}
	}
	if sleepFn == nil {
		sleepFn = time.Sleep
	}

	sig := SignWebhookHMAC(secret, timestampMs, payloadJSON)
	backoffs := []time.Duration{100 * time.Millisecond, 200 * time.Millisecond, 400 * time.Millisecond}

	var lastCode int64
	var lastErr string
	var attempts int64

	for attempt := 0; attempt <= MaxWebhookRetries; attempt++ {
		if attempt > 0 {
			sleepFn(backoffs[attempt-1])
		}
		attempts = int64(attempt + 1)

		req, reqErr := http.NewRequestWithContext(ctx, http.MethodPost, cleanedURL, bytes.NewReader(payloadJSON))
		if reqErr != nil {
			lastErr = reqErr.Error()
			continue
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("User-Agent", "GrabLab-CMS-Forms/1.8.0")
		req.Header.Set("X-GrabLab-Event", "form.submitted")
		req.Header.Set("X-GrabLab-Delivery-Id", deliveryID)
		req.Header.Set("X-GrabLab-Timestamp", strconv.FormatInt(timestampMs, 10))
		if secret != "" {
			req.Header.Set("X-GrabLab-Signature", sig)
			req.Header.Set("X-GrabLab-Signature-Alg", "hmac-sha256")
		}

		resp, doErr := client.Do(req)
		if doErr != nil {
			lastErr = doErr.Error()
			lastCode = 0
			continue
		}
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		_ = resp.Body.Close()

		lastCode = int64(resp.StatusCode)
		if resp.StatusCode >= 200 && resp.StatusCode <= 299 {
			return WebhookResult{
				Status:      "delivered",
				HTTPCode:    lastCode,
				HTTPCodeStr: strconv.FormatInt(lastCode, 10),
				Attempts:    attempts,
				AttemptsStr: strconv.FormatInt(attempts, 10),
				LastError:   "",
				Signature:   sig,
			}
		}
		lastErr = fmt.Sprintf("HTTP %d", resp.StatusCode)
		if resp.StatusCode >= 400 && resp.StatusCode < 500 && resp.StatusCode != http.StatusTooManyRequests {
			break
		}
	}

	return WebhookResult{
		Status:      "failed",
		HTTPCode:    lastCode,
		HTTPCodeStr: strconv.FormatInt(lastCode, 10),
		Attempts:    attempts,
		AttemptsStr: strconv.FormatInt(attempts, 10),
		LastError:   lastErr,
		Signature:   sig,
	}
}
