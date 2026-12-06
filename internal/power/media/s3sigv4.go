// What this file does: Implements pure-Go AWS SigV4 pre-signed GET URL generation and GRAB-E402 SSRF endpoint validation for opt-in S3 and Backblaze B2 digital asset vault downloads.
// What happens if deleted: S3 / Backblaze B2 pre-signed URL generation and GRAB-E402 endpoint allowlist tests fail.

package media

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"net"
	"net/url"
	"os"
	"sort"
	"strconv"
	"strings"
	"time"
)

// StorageConfig holds env-configured object storage parameters (Q2: local default, S3/B2 opt-in via .env).
type StorageConfig struct {
	Backend        string
	Endpoint       string
	Region         string
	Bucket         string
	AccessKeyID    string
	SecretAccessKey string
	ForcePathStyle bool
}

// LoadStorageConfigFromEnv loads Milestone 5C Q2 storage settings from process environment variables.
func LoadStorageConfigFromEnv() StorageConfig {
	backend := strings.ToLower(strings.TrimSpace(os.Getenv("GRABLAB_MEDIA_BACKEND")))
	if backend != "s3" && backend != "b2" {
		backend = "local"
	}
	region := strings.TrimSpace(os.Getenv("GRABLAB_S3_REGION"))
	if region == "" {
		region = "us-east-1"
	}
	fps := strings.EqualFold(strings.TrimSpace(os.Getenv("GRABLAB_S3_FORCE_PATH_STYLE")), "true") ||
		strings.TrimSpace(os.Getenv("GRABLAB_S3_FORCE_PATH_STYLE")) == "1"
	return StorageConfig{
		Backend:         backend,
		Endpoint:        strings.TrimSpace(os.Getenv("GRABLAB_S3_ENDPOINT")),
		Region:          region,
		Bucket:          strings.TrimSpace(os.Getenv("GRABLAB_S3_BUCKET")),
		AccessKeyID:     strings.TrimSpace(os.Getenv("GRABLAB_S3_ACCESS_KEY_ID")),
		SecretAccessKey: strings.TrimSpace(os.Getenv("GRABLAB_S3_SECRET_ACCESS_KEY")),
		ForcePathStyle:  fps,
	}
}

// ValidateRemoteEndpoint enforces GRAB-E402 SSRF rules on S3/Backblaze B2 endpoint URLs.
func ValidateRemoteEndpoint(raw string, allowLoopbackTest bool) (string, error) {
	u := strings.TrimSpace(raw)
	if u == "" {
		return "", errors.New("GRAB-E402: remote storage endpoint is required")
	}
	if strings.ContainsAny(u, " \t\r\n\\") {
		return "", errors.New("GRAB-E402: endpoint contains forbidden whitespace or backslash")
	}
	parsed, err := url.Parse(u)
	if err != nil {
		return "", fmt.Errorf("GRAB-E402: invalid endpoint URL: %w", err)
	}
	if parsed.User != nil {
		return "", errors.New("GRAB-E402: endpoint URL must not include userinfo")
	}
	scheme := strings.ToLower(parsed.Scheme)
	host := strings.ToLower(parsed.Hostname())
	if host == "" {
		return "", errors.New("GRAB-E402: endpoint host is required")
	}
	isLoopback := host == "127.0.0.1" || host == "localhost" || host == "::1"
	if allowLoopbackTest && isLoopback && (scheme == "http" || scheme == "https") {
		return strings.TrimRight(u, "/"), nil
	}
	if scheme != "https" {
		return "", errors.New("GRAB-E402: remote storage endpoint must use https://")
	}
	if host == "localhost" || strings.HasSuffix(host, ".local") || strings.HasSuffix(host, ".internal") {
		return "", fmt.Errorf("GRAB-E402: blocked private storage host %q", host)
	}
	if ip := net.ParseIP(host); ip != nil {
		if ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsMulticast() || ip.IsUnspecified() {
			return "", fmt.Errorf("GRAB-E402: blocked private/metadata storage IP %q", host)
		}
	}
	return strings.TrimRight(u, "/"), nil
}

func awsURIEncode(s string, encodeSlash bool) string {
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		c := s[i]
		if (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_' || c == '-' || c == '~' || c == '.' {
			b.WriteByte(c)
		} else if c == '/' && !encodeSlash {
			b.WriteByte('/')
		} else {
			b.WriteString(fmt.Sprintf("%%%02X", c))
		}
	}
	return b.String()
}

func hmacSHA256(key []byte, data string) []byte {
	mac := hmac.New(sha256.New, key)
	mac.Write([]byte(data))
	return mac.Sum(nil)
}

func sha256HexStr(s string) string {
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:])
}

// PresignS3GetURL builds an AWS Signature Version 4 pre-signed GET URL for S3 or Backblaze B2.
func PresignS3GetURL(cfg StorageConfig, objectKey string, expirySeconds int64, now time.Time, allowLoopbackTest bool) (string, error) {
	if cfg.Backend != "s3" && cfg.Backend != "b2" {
		return "", fmt.Errorf("unsupported remote backend %q", cfg.Backend)
	}
	endpoint, err := ValidateRemoteEndpoint(cfg.Endpoint, allowLoopbackTest)
	if err != nil {
		return "", err
	}
	if strings.TrimSpace(cfg.Bucket) == "" || strings.TrimSpace(cfg.AccessKeyID) == "" || strings.TrimSpace(cfg.SecretAccessKey) == "" {
		return "", errors.New("missing S3/B2 bucket or credentials")
	}
	cleanedKey := strings.TrimLeft(strings.TrimSpace(objectKey), "/")
	if cleanedKey == "" || strings.Contains(cleanedKey, "..") || strings.Contains(cleanedKey, "\\") {
		return "", errors.New("invalid remote object key")
	}
	if expirySeconds < 1 {
		expirySeconds = 60
	}
	if expirySeconds > 604800 {
		expirySeconds = 604800
	}

	epURL, err := url.Parse(endpoint)
	if err != nil {
		return "", err
	}
	hostHeader := epURL.Host
	canonicalPath := "/" + awsURIEncode(cfg.Bucket, true) + "/" + awsURIEncode(cleanedKey, false)
	if !cfg.ForcePathStyle && !strings.HasPrefix(strings.ToLower(epURL.Hostname()), strings.ToLower(cfg.Bucket)+".") {
		hostHeader = cfg.Bucket + "." + epURL.Host
		canonicalPath = "/" + awsURIEncode(cleanedKey, false)
	}

	utc := now.UTC()
	amzDate := utc.Format("20060102T150405Z")
	dateStamp := utc.Format("20060102")
	region := strings.TrimSpace(cfg.Region)
	if region == "" {
		region = "us-east-1"
	}
	credentialScope := fmt.Sprintf("%s/%s/s3/aws4_request", dateStamp, region)

	qParams := map[string]string{
		"X-Amz-Algorithm":     "AWS4-HMAC-SHA256",
		"X-Amz-Credential":    cfg.AccessKeyID + "/" + credentialScope,
		"X-Amz-Date":          amzDate,
		"X-Amz-Expires":       strconv.FormatInt(expirySeconds, 10),
		"X-Amz-SignedHeaders": "host",
	}
	keys := make([]string, 0, len(qParams))
	for k := range qParams {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	qParts := make([]string, 0, len(keys))
	for _, k := range keys {
		qParts = append(qParts, awsURIEncode(k, true)+"="+awsURIEncode(qParams[k], true))
	}
	canonicalQuery := strings.Join(qParts, "&")
	canonicalHeaders := "host:" + strings.ToLower(hostHeader) + "\n"
	canonicalRequest := strings.Join([]string{
		"GET",
		canonicalPath,
		canonicalQuery,
		canonicalHeaders,
		"host",
		"UNSIGNED-PAYLOAD",
	}, "\n")

	stringToSign := strings.Join([]string{
		"AWS4-HMAC-SHA256",
		amzDate,
		credentialScope,
		sha256HexStr(canonicalRequest),
	}, "\n")

	kDate := hmacSHA256([]byte("AWS4"+cfg.SecretAccessKey), dateStamp)
	kRegion := hmacSHA256(kDate, region)
	kService := hmacSHA256(kRegion, "s3")
	kSigning := hmacSHA256(kService, "aws4_request")
	signature := hex.EncodeToString(hmacSHA256(kSigning, stringToSign))

	return fmt.Sprintf("%s://%s%s?%s&X-Amz-Signature=%s", epURL.Scheme, hostHeader, canonicalPath, canonicalQuery, signature), nil
}
