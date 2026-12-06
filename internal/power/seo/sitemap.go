// What this file does: Generates dynamic XML sitemaps (/sitemap.xml, /sitemap-index.xml, /sitemap-{page}.xml) with xhtml:link hreflang alternates, noindex exclusion, and sanitized /robots.txt output.
// What happens if deleted: Automated /sitemap.xml and /robots.txt generation for Milestone 5E fails.

package seo

import (
	"fmt"
	"html"
	"sort"
	"strconv"
	"strings"
)

const DefaultSitemapPageSize = 5000

// SitemapURL represents a single canonical URL and its hreflang alternates for XML sitemap emission.
type SitemapURL struct {
	Loc             string          `json:"loc"`
	LastMod         string          `json:"lastmod"`
	Status          string          `json:"status"`
	RobotsDirective string          `json:"robots_directive"`
	Alternates      []AlternateLink `json:"alternates"`
}

// IsIndexable returns true only for live published URLs without a noindex directive.
func (u SitemapURL) IsIndexable() bool {
	if strings.TrimSpace(u.Loc) == "" {
		return false
	}
	st := strings.ToLower(strings.TrimSpace(u.Status))
	if st != "" && st != "published" && st != "needs_update" {
		return false
	}
	if strings.Contains(strings.ToLower(u.RobotsDirective), "noindex") {
		return false
	}
	return true
}

// FilterIndexableURLs strips draft, in_review, scheduled, and noindex entries and sorts deterministically by Loc.
func FilterIndexableURLs(urls []SitemapURL) []SitemapURL {
	out := make([]SitemapURL, 0, len(urls))
	seen := make(map[string]bool, len(urls))
	for _, u := range urls {
		if !u.IsIndexable() {
			continue
		}
		loc := strings.TrimSpace(u.Loc)
		if seen[loc] {
			continue
		}
		seen[loc] = true
		u.Loc = loc
		out = append(out, u)
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].Loc < out[j].Loc
	})
	return out
}

// BuildSitemapXML generates a canonical XML urlset document including xhtml:link hreflang alternates.
func BuildSitemapXML(urls []SitemapURL) string {
	clean := FilterIndexableURLs(urls)
	var b strings.Builder
	b.WriteString(`<?xml version="1.0" encoding="UTF-8"?>` + "\n")
	b.WriteString(`<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">` + "\n")
	for _, u := range clean {
		b.WriteString("  <url>\n")
		b.WriteString("    <loc>" + html.EscapeString(u.Loc) + "</loc>\n")
		if lm := strings.TrimSpace(u.LastMod); lm != "" {
			b.WriteString("    <lastmod>" + html.EscapeString(lm) + "</lastmod>\n")
		}
		hasDefault := ""
		seenAlt := make(map[string]bool, len(u.Alternates))
		for _, alt := range u.Alternates {
			hl := strings.TrimSpace(alt.Hreflang)
			hr := strings.TrimSpace(alt.Href)
			if hl == "" || hr == "" || seenAlt[hl] {
				continue
			}
			seenAlt[hl] = true
			if alt.IsDefault {
				hasDefault = hr
			}
			b.WriteString(fmt.Sprintf(`    <xhtml:link rel="alternate" hreflang="%s" href="%s"/>`+"\n", html.EscapeString(hl), html.EscapeString(hr)))
		}
		if hasDefault != "" && !seenAlt["x-default"] {
			b.WriteString(fmt.Sprintf(`    <xhtml:link rel="alternate" hreflang="x-default" href="%s"/>`+"\n", html.EscapeString(hasDefault)))
		}
		b.WriteString("  </url>\n")
	}
	b.WriteString("</urlset>\n")
	return b.String()
}

// BuildSitemapIndexXML generates a paginated sitemapindex document when total URLs exceed pageSize.
func BuildSitemapIndexXML(origin string, totalURLs int, pageSize int, lastMod string) string {
	if pageSize <= 0 {
		pageSize = DefaultSitemapPageSize
	}
	pages := (totalURLs + pageSize - 1) / pageSize
	if pages < 1 {
		pages = 1
	}
	baseOrigin := strings.TrimRight(strings.TrimSpace(origin), "/")
	var b strings.Builder
	b.WriteString(`<?xml version="1.0" encoding="UTF-8"?>` + "\n")
	b.WriteString(`<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">` + "\n")
	for p := 1; p <= pages; p++ {
		loc := fmt.Sprintf("%s/sitemap-%d.xml", baseOrigin, p)
		b.WriteString("  <sitemap>\n")
		b.WriteString("    <loc>" + html.EscapeString(loc) + "</loc>\n")
		if lm := strings.TrimSpace(lastMod); lm != "" {
			b.WriteString("    <lastmod>" + html.EscapeString(lm) + "</lastmod>\n")
		}
		b.WriteString("  </sitemap>\n")
	}
	b.WriteString("</sitemapindex>\n")
	return b.String()
}

// BuildSitemapPageXML slices indexable URLs for a 1-indexed page number.
func BuildSitemapPageXML(urls []SitemapURL, page int, pageSize int) (string, bool) {
	if pageSize <= 0 {
		pageSize = DefaultSitemapPageSize
	}
	clean := FilterIndexableURLs(urls)
	if page < 1 {
		return "", false
	}
	start := (page - 1) * pageSize
	if start >= len(clean) && !(page == 1 && len(clean) == 0) {
		return "", false
	}
	end := start + pageSize
	if end > len(clean) {
		end = len(clean)
	}
	return BuildSitemapXML(clean[start:end]), true
}

// BuildRobotsTxt sanitizes admin-configured robots rules and guarantees a canonical Sitemap: footer.
func BuildRobotsTxt(customDirectives string, origin string) string {
	raw := strings.ReplaceAll(customDirectives, "\r\n", "\n")
	raw = strings.ReplaceAll(raw, "\r", "\n")
	raw = strings.ReplaceAll(raw, "\x00", "")

	var lines []string
	hasSitemap := false
	for _, line := range strings.Split(raw, "\n") {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" {
			continue
		}
		if strings.HasPrefix(strings.ToLower(trimmed), "sitemap:") {
			hasSitemap = true
			continue
		}
		lines = append(lines, trimmed)
	}
	if len(lines) == 0 {
		lines = []string{
			"User-agent: *",
			"Disallow: /admin/",
			"Disallow: /api/",
			"Disallow: /downloads/",
		}
	}
	baseOrigin := strings.TrimRight(strings.TrimSpace(origin), "/")
	sitemapURL := "/sitemap.xml"
	if baseOrigin != "" {
		sitemapURL = baseOrigin + "/sitemap.xml"
	}
	_ = hasSitemap
	lines = append(lines, "Sitemap: "+sitemapURL)
	return strings.Join(lines, "\n") + "\n"
}

// FormatSitemapStats returns exact int64 and ADR-025c base-10 wire counts for sitemap inspection.
func FormatSitemapStats(urls []SitemapURL, pageSize int) (int64, string, int64, string) {
	if pageSize <= 0 {
		pageSize = DefaultSitemapPageSize
	}
	clean := FilterIndexableURLs(urls)
	total := int64(len(clean))
	pages := (total + int64(pageSize) - 1) / int64(pageSize)
	if pages < 1 {
		pages = 1
	}
	return total, strconv.FormatInt(total, 10), pages, strconv.FormatInt(pages, 10)
}
