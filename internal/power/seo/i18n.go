// What this file does: Implements Milestone 5E BCP-47 locale validation, root-vs-prefixed URL routing (Q4), reciprocal hreflang/x-default tag generation, and source SHA-256 translation drift detection.
// What happens if deleted: Multi-language i18n routing, hreflang cluster emission, and Needs Update drift detection stop working.

package seo

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"html"
	"regexp"
	"sort"
	"strings"
)

var (
	bcp47Pattern            = regexp.MustCompile(`^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$`)
	ErrInvalidLocaleCode    = errors.New("locale code must match BCP-47 ^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$")
	ErrReservedLocalePrefix = errors.New("locale prefix collides with reserved CMS route prefix")
	ErrInvalidSlug          = errors.New("localized slug must contain valid URL characters")
	ErrLocaleInUse          = errors.New("cannot delete locale while entry localizations reference it")
)

var reservedLocalePrefixes = map[string]bool{
	"admin": true, "api": true, "static": true, "downloads": true, "media": true,
	"login": true, "logout": true, "setup": true, "search": true, "shop": true,
	"books": true, "series": true, "authors": true, "forms": true, "category": true,
	"tag": true, "sitemap": true, "robots": true, "_health": true, "_ready": true,
}

// Locale models a cms_locales row with ADR-025c base-10 wire strings.
type Locale struct {
	Code         string `json:"code"`
	Label        string `json:"label"`
	NativeLabel  string `json:"native_label"`
	URLPrefix    string `json:"url_prefix"`
	IsDefault    bool   `json:"is_default"`
	IsRTL        bool   `json:"is_rtl"`
	IsActive     bool   `json:"is_active"`
	SortOrder    int64  `json:"sort_order"`
	SortOrderStr string `json:"sort_order_str"`
	CreatedAtMs  int64  `json:"created_at_ms"`
	CreatedAtStr string `json:"created_at_ms_str"`
	UpdatedAtMs  int64  `json:"updated_at_ms"`
	UpdatedAtStr string `json:"updated_at_ms_str"`
}

// EntryLocalization models a cms_entry_localizations row with ADR-025c base-10 wire strings.
type EntryLocalization struct {
	ID                 string `json:"id"`
	EntryID            int64  `json:"entry_id"`
	EntryIDStr         string `json:"entry_id_str"`
	LocaleCode         string `json:"locale_code"`
	Slug               string `json:"slug"`
	FullPath           string `json:"full_path"`
	Title              string `json:"title"`
	BodyHTML           string `json:"body_html"`
	Excerpt            string `json:"excerpt"`
	CustomFieldsJSON   string `json:"custom_fields_json"`
	MetaTitle          string `json:"meta_title"`
	MetaDescription    string `json:"meta_description"`
	CanonicalURL       string `json:"canonical_url"`
	RobotsDirective    string `json:"robots_directive"`
	OGImageMediaID     *int64 `json:"og_image_media_id,omitempty"`
	SchemaType         string `json:"schema_type"`
	SchemaOverrideJSON string `json:"schema_override_json"`
	TranslationStatus  string `json:"translation_status"`
	SourceSHA256       string `json:"source_sha256"`
	PublishedAtMs      int64  `json:"published_at_ms"`
	PublishedAtStr     string `json:"published_at_ms_str"`
	CreatedAtMs        int64  `json:"created_at_ms"`
	CreatedAtStr       string `json:"created_at_ms_str"`
	UpdatedAtMs        int64  `json:"updated_at_ms"`
	UpdatedAtStr       string `json:"updated_at_ms_str"`
}

// SEOTemplate models a cms_seo_templates row.
type SEOTemplate struct {
	ID                  string `json:"id"`
	ContentTypeSlug     string `json:"content_type_slug"`
	TitleTemplate       string `json:"title_template"`
	DescriptionTemplate string `json:"description_template"`
	DefaultSchemaType   string `json:"default_schema_type"`
	DefaultRobots       string `json:"default_robots"`
	OGFallbackMediaID   *int64 `json:"og_fallback_media_id,omitempty"`
	UpdatedAtMs         int64  `json:"updated_at_ms"`
	UpdatedAtStr        string `json:"updated_at_ms_str"`
}

// AlternateLink represents a single hreflang alternate URL for an entry cluster.
type AlternateLink struct {
	Hreflang  string `json:"hreflang"`
	Href      string `json:"href"`
	IsDefault bool   `json:"is_default"`
}

// ValidateBCP47Locale validates and canonicalizes a BCP-47 locale tag (e.g. en, es, fr, pt-BR).
func ValidateBCP47Locale(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if reservedLocalePrefixes[strings.ToLower(trimmed)] {
		return "", ErrReservedLocalePrefix
	}
	if !bcp47Pattern.MatchString(trimmed) {
		return "", ErrInvalidLocaleCode
	}
	parts := strings.Split(trimmed, "-")
	lang := strings.ToLower(parts[0])
	if reservedLocalePrefixes[lang] {
		return "", ErrReservedLocalePrefix
	}
	if len(parts) == 1 {
		return lang, nil
	}
	sub := parts[1]
	if len(sub) == 2 {
		sub = strings.ToUpper(sub)
	} else if len(sub) == 4 {
		sub = strings.ToUpper(sub[:1]) + strings.ToLower(sub[1:])
	}
	norm := lang + "-" + sub
	if reservedLocalePrefixes[strings.ToLower(norm)] {
		return "", ErrReservedLocalePrefix
	}
	return norm, nil
}

// NormalizeURLPrefix resolves the clean URL prefix for a locale (empty for default locale, lowercased code otherwise).
func NormalizeURLPrefix(localeCode string, isDefault bool, customPrefix string) (string, error) {
	if isDefault {
		return "", nil
	}
	raw := strings.TrimSpace(customPrefix)
	if raw == "" {
		raw = localeCode
	}
	raw = strings.Trim(strings.ToLower(raw), "/")
	if raw == "" || strings.ContainsAny(raw, "/\\?# \t\r\n.") {
		return "", ErrReservedLocalePrefix
	}
	if reservedLocalePrefixes[raw] {
		return "", ErrReservedLocalePrefix
	}
	return raw, nil
}

// ComputeLocalizedFullPath computes root URLs for default locale (/about, /blog/post) and prefixed URLs for added locales (/es/about, /es/blog/post).
func ComputeLocalizedFullPath(localeCode string, isDefault bool, urlPrefix string, baseFullPath string, localizedSlug string) (string, error) {
	cleanSlug := strings.ToLower(strings.Trim(strings.TrimSpace(localizedSlug), "/"))
	if cleanSlug == "" || strings.ContainsAny(cleanSlug, "/\\?# \t\r\n") || strings.Contains(cleanSlug, "..") {
		return "", ErrInvalidSlug
	}
	baseNorm := "/" + strings.Trim(strings.TrimSpace(baseFullPath), "/")
	if baseNorm == "/" {
		if isDefault {
			return "/" + cleanSlug, nil
		}
		pref, err := NormalizeURLPrefix(localeCode, false, urlPrefix)
		if err != nil {
			return "", err
		}
		return "/" + pref + "/" + cleanSlug, nil
	}
	segs := strings.Split(strings.TrimPrefix(baseNorm, "/"), "/")
	segs[len(segs)-1] = cleanSlug
	rootPath := "/" + strings.Join(segs, "/")
	if isDefault {
		return rootPath, nil
	}
	pref, err := NormalizeURLPrefix(localeCode, false, urlPrefix)
	if err != nil {
		return "", err
	}
	return "/" + pref + rootPath, nil
}

// ComputeSourceSHA256 hashes source content fields for translation drift detection.
func ComputeSourceSHA256(title, bodyHTML, metaTitle, metaDescription string) string {
	h := sha256.New()
	h.Write([]byte(strings.TrimSpace(title)))
	h.Write([]byte("\x00"))
	h.Write([]byte(strings.TrimSpace(bodyHTML)))
	h.Write([]byte("\x00"))
	h.Write([]byte(strings.TrimSpace(metaTitle)))
	h.Write([]byte("\x00"))
	h.Write([]byte(strings.TrimSpace(metaDescription)))
	return hex.EncodeToString(h.Sum(nil))
}

// ResolveHTMLDir returns "rtl" for right-to-left locales and "ltr" otherwise.
func ResolveHTMLDir(isRTL bool) string {
	if isRTL {
		return "rtl"
	}
	return "ltr"
}

// BuildHeadHreflangHTML builds self-canonical + reciprocal hreflang alternate + x-default link tags.
func BuildHeadHreflangHTML(origin string, canonicalURL string, alternates []AlternateLink) string {
	baseOrigin := strings.TrimRight(strings.TrimSpace(origin), "/")
	qualify := func(raw string) string {
		r := strings.TrimSpace(raw)
		if r == "" {
			return ""
		}
		if strings.HasPrefix(r, "http://") || strings.HasPrefix(r, "https://") {
			return r
		}
		if !strings.HasPrefix(r, "/") {
			r = "/" + r
		}
		if baseOrigin != "" {
			return baseOrigin + r
		}
		return r
	}

	var lines []string
	if canon := qualify(canonicalURL); canon != "" {
		lines = append(lines, `<link rel="canonical" href="`+html.EscapeString(canon)+`">`)
	}

	seen := make(map[string]bool, len(alternates))
	sorted := make([]AlternateLink, 0, len(alternates))
	var defaultHref string
	for _, alt := range alternates {
		code := strings.TrimSpace(alt.Hreflang)
		href := qualify(alt.Href)
		if code == "" || href == "" || seen[code] {
			continue
		}
		seen[code] = true
		sorted = append(sorted, AlternateLink{Hreflang: code, Href: href, IsDefault: alt.IsDefault})
		if alt.IsDefault {
			defaultHref = href
		}
	}
	sort.Slice(sorted, func(i, j int) bool {
		if sorted[i].IsDefault != sorted[j].IsDefault {
			return sorted[i].IsDefault
		}
		return sorted[i].Hreflang < sorted[j].Hreflang
	})

	for _, alt := range sorted {
		lines = append(lines, `<link rel="alternate" hreflang="`+html.EscapeString(alt.Hreflang)+`" href="`+html.EscapeString(alt.Href)+`">`)
	}
	if defaultHref != "" && !seen["x-default"] {
		lines = append(lines, `<link rel="alternate" hreflang="x-default" href="`+html.EscapeString(defaultHref)+`">`)
	}
	return strings.Join(lines, "\n  ")
}
