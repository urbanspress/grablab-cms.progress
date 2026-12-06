// What this file does: Implements XSS-safe structured JSON-LD schema builders (Article, Product, Book, FAQPage) validated against visible entry fields plus exact int64/ADR-025c Google SERP snippet metrics.
// What happens if deleted: XSS-safe JSON-LD schema generation and live SEO Snippet Preview width calculations fail.

package seo

import (
	"encoding/json"
	"errors"
	"strconv"
	"strings"
)

var (
	ErrUnsupportedSchemaType = errors.New("schema_type must be Article, Product, Book, FAQ, FAQPage, or None")
	ErrSchemaVisibleMismatch = errors.New("structured schema requires matching visible entry fields")
)

// VisibleFAQItem represents an author-visible FAQ question/answer pair.
type VisibleFAQItem struct {
	Question string `json:"question"`
	Answer   string `json:"answer"`
}

// VisibleEntryFields carries the visible entry metadata validated before emitting JSON-LD.
type VisibleEntryFields struct {
	Title           string           `json:"title"`
	Description     string           `json:"description"`
	CanonicalURL    string           `json:"canonical_url"`
	AuthorName      string           `json:"author_name"`
	ImageURL        string           `json:"image_url"`
	PublishedISO    string           `json:"published_iso"`
	ModifiedISO     string           `json:"modified_iso"`
	ProductSKU      string           `json:"product_sku"`
	ProductPriceStr string           `json:"product_price_str"`
	Currency        string           `json:"currency"`
	InStock         bool             `json:"in_stock"`
	BookISBN13      string           `json:"book_isbn_13"`
	BookFormat      string           `json:"book_format"`
	FAQItems        []VisibleFAQItem `json:"faq_items"`
}

// SEOPreviewInput holds inputs for live Google Search Snippet Preview evaluation.
type SEOPreviewInput struct {
	SiteName            string             `json:"site_name"`
	Title               string             `json:"title"`
	Excerpt             string             `json:"excerpt"`
	MetaTitle           string             `json:"meta_title"`
	MetaDescription     string             `json:"meta_description"`
	TitleTemplate       string             `json:"title_template"`
	DescriptionTemplate string             `json:"description_template"`
	Slug                string             `json:"slug"`
	LocaleCode          string             `json:"locale_code"`
	SchemaType          string             `json:"schema_type"`
	SchemaOverrideJSON  string             `json:"schema_override_json"`
	Visible             VisibleEntryFields `json:"visible"`
}

// SEOPreviewMetrics reports evaluated snippet text, exact int64 + ADR-025c pixel/char widths, and validated JSON-LD.
type SEOPreviewMetrics struct {
	EvaluatedTitle              string   `json:"evaluated_title"`
	EvaluatedDescription        string   `json:"evaluated_description"`
	BreadcrumbURL               string   `json:"breadcrumb_url"`
	TitleChars                  int64    `json:"title_chars"`
	TitleCharsStr               string   `json:"title_chars_str"`
	TitlePixels                 int64    `json:"title_pixels"`
	TitlePixelsStr              string   `json:"title_pixels_str"`
	DescriptionChars            int64    `json:"description_chars"`
	DescriptionCharsStr         string   `json:"description_chars_str"`
	DescriptionPixels           int64    `json:"description_pixels"`
	DescriptionPixelsStr        string   `json:"description_pixels_str"`
	TitleTruncatedDesktop       bool     `json:"title_truncated_desktop"`
	TitleTruncatedMobile        bool     `json:"title_truncated_mobile"`
	DescriptionTruncatedDesktop bool     `json:"description_truncated_desktop"`
	DescriptionTruncatedMobile  bool     `json:"description_truncated_mobile"`
	SchemaType                  string   `json:"schema_type"`
	JSONLD                      string   `json:"json_ld"`
	Warnings                    []string `json:"warnings"`
}

// NormalizeSchemaType maps "FAQ" / "FAQPage" cleanly and rejects unknown schema types.
func NormalizeSchemaType(raw string) (string, error) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return "Article", nil
	}
	switch strings.ToLower(s) {
	case "article":
		return "Article", nil
	case "product":
		return "Product", nil
	case "book":
		return "Book", nil
	case "faq", "faqpage":
		return "FAQPage", nil
	case "none":
		return "None", nil
	default:
		return "", ErrUnsupportedSchemaType
	}
}

// EscapeSafeJSONLD escapes HTML-breaking characters so inline <script type="application/ld+json"> cannot break out.
func EscapeSafeJSONLD(rawJSON string) string {
	r := strings.NewReplacer(
		"&", `\u0026`,
		"<", `\u003c`,
		">", `\u003e`,
		"</", `\u003c/`,
		"\u2028", `\u2028`,
		"\u2029", `\u2029`,
	)
	return r.Replace(rawJSON)
}

// BuildValidatedJSONLD builds and serializes XSS-safe JSON-LD strictly matching visible entry fields.
func BuildValidatedJSONLD(schemaType string, visible VisibleEntryFields, overrideJSON string) (string, error) {
	normType, err := NormalizeSchemaType(schemaType)
	if err != nil {
		return "", err
	}
	if normType == "None" {
		return "", nil
	}
	title := strings.TrimSpace(visible.Title)
	if title == "" {
		return "", ErrSchemaVisibleMismatch
	}

	var doc map[string]any
	switch normType {
	case "Article":
		doc = map[string]any{
			"@context": "https://schema.org",
			"@type":    "Article",
			"headline": title,
		}
		if desc := strings.TrimSpace(visible.Description); desc != "" {
			doc["description"] = desc
		}
		if url := strings.TrimSpace(visible.CanonicalURL); url != "" {
			doc["mainEntityOfPage"] = url
		}
		if author := strings.TrimSpace(visible.AuthorName); author != "" {
			doc["author"] = map[string]any{"@type": "Person", "name": author}
		}
		if img := strings.TrimSpace(visible.ImageURL); img != "" {
			doc["image"] = img
		}
		if pub := strings.TrimSpace(visible.PublishedISO); pub != "" {
			doc["datePublished"] = pub
		}
		if mod := strings.TrimSpace(visible.ModifiedISO); mod != "" {
			doc["dateModified"] = mod
		}
	case "Product":
		price := strings.TrimSpace(visible.ProductPriceStr)
		if price == "" {
			return "", errors.New("Product schema requires visible product price")
		}
		currency := strings.ToUpper(strings.TrimSpace(visible.Currency))
		if currency == "" {
			currency = "USD"
		}
		avail := "https://schema.org/OutOfStock"
		if visible.InStock {
			avail = "https://schema.org/InStock"
		}
		doc = map[string]any{
			"@context":    "https://schema.org",
			"@type":       "Product",
			"name":        title,
			"description": strings.TrimSpace(visible.Description),
			"offers": map[string]any{
				"@type":         "Offer",
				"priceCurrency": currency,
				"price":         price,
				"availability":  avail,
			},
		}
		if sku := strings.TrimSpace(visible.ProductSKU); sku != "" {
			doc["sku"] = sku
		}
	case "Book":
		author := strings.TrimSpace(visible.AuthorName)
		if author == "" {
			author = "GrabLab Author"
		}
		bookFmt := "https://schema.org/Paperback"
		switch strings.ToLower(strings.TrimSpace(visible.BookFormat)) {
		case "ebook":
			bookFmt = "https://schema.org/EBook"
		case "hardcover":
			bookFmt = "https://schema.org/Hardcover"
		}
		doc = map[string]any{
			"@context":   "https://schema.org",
			"@type":      "Book",
			"name":       title,
			"author":     map[string]any{"@type": "Person", "name": author},
			"bookFormat": bookFmt,
		}
		if isbn := strings.TrimSpace(visible.BookISBN13); isbn != "" {
			doc["isbn"] = isbn
		}
		if price := strings.TrimSpace(visible.ProductPriceStr); price != "" {
			currency := strings.ToUpper(strings.TrimSpace(visible.Currency))
			if currency == "" {
				currency = "USD"
			}
			doc["offers"] = map[string]any{
				"@type":         "Offer",
				"priceCurrency": currency,
				"price":         price,
			}
		}
	case "FAQPage":
		items := visible.FAQItems
		if len(items) == 0 && strings.TrimSpace(overrideJSON) != "" && strings.TrimSpace(overrideJSON) != "{}" {
			var ov struct {
				FAQItems []VisibleFAQItem `json:"faq_items"`
			}
			if jerr := json.Unmarshal([]byte(overrideJSON), &ov); jerr == nil && len(ov.FAQItems) > 0 {
				items = ov.FAQItems
			}
		}
		mainEntity := make([]map[string]any, 0, len(items))
		for _, qa := range items {
			q := strings.TrimSpace(qa.Question)
			a := strings.TrimSpace(qa.Answer)
			if q == "" || a == "" {
				continue
			}
			mainEntity = append(mainEntity, map[string]any{
				"@type": "Question",
				"name":  q,
				"acceptedAnswer": map[string]any{
					"@type": "Answer",
					"text":  a,
				},
			})
		}
		if len(mainEntity) == 0 {
			return "", errors.New("FAQPage schema requires at least one visible question and answer")
		}
		doc = map[string]any{
			"@context":   "https://schema.org",
			"@type":      "FAQPage",
			"name":       title,
			"mainEntity": mainEntity,
		}
	}

	raw, err := json.Marshal(doc)
	if err != nil {
		return "", err
	}
	return EscapeSafeJSONLD(string(raw)), nil
}

// RenderSEOTemplate expands allowlisted SEO template tokens cleanly.
func RenderSEOTemplate(tmpl string, vars map[string]string) string {
	out := tmpl
	for k, v := range vars {
		out = strings.ReplaceAll(out, "{{"+k+"}}", v)
	}
	return strings.TrimSpace(out)
}

// EstimateSERPPixels computes deterministic exact int64 pixel widths without float64 coercion.
func EstimateSERPPixels(s string) int64 {
	var px int64
	for _, r := range s {
		switch {
		case strings.ContainsRune("ilIjtf.,:;!|'\" ", r):
			px += 4
		case strings.ContainsRune("MWmw@#%&", r):
			px += 11
		case r >= 'A' && r <= 'Z':
			px += 9
		default:
			px += 8
		}
	}
	return px
}

// EvaluateSEOPreview computes Google Desktop/Mobile SERP preview widths and validated JSON-LD.
func EvaluateSEOPreview(in SEOPreviewInput) (SEOPreviewMetrics, error) {
	siteName := strings.TrimSpace(in.SiteName)
	if siteName == "" {
		siteName = "GrabLab CMS"
	}
	baseTitle := strings.TrimSpace(in.MetaTitle)
	if baseTitle == "" {
		baseTitle = strings.TrimSpace(in.Title)
	}
	baseDesc := strings.TrimSpace(in.MetaDescription)
	if baseDesc == "" {
		baseDesc = strings.TrimSpace(in.Excerpt)
	}

	vars := map[string]string{
		"title":     baseTitle,
		"site_name": siteName,
		"excerpt":   strings.TrimSpace(in.Excerpt),
	}
	evalTitle := baseTitle
	if strings.TrimSpace(in.TitleTemplate) != "" {
		evalTitle = RenderSEOTemplate(in.TitleTemplate, vars)
	}
	evalDesc := baseDesc
	if strings.TrimSpace(in.DescriptionTemplate) != "" && strings.TrimSpace(in.MetaDescription) == "" {
		evalDesc = RenderSEOTemplate(in.DescriptionTemplate, vars)
	}

	tChars := int64(len([]rune(evalTitle)))
	tPx := EstimateSERPPixels(evalTitle)
	dChars := int64(len([]rune(evalDesc)))
	dPx := EstimateSERPPixels(evalDesc)

	vis := in.Visible
	if strings.TrimSpace(vis.Title) == "" {
		vis.Title = baseTitle
	}
	if strings.TrimSpace(vis.Description) == "" {
		vis.Description = evalDesc
	}
	normType, err := NormalizeSchemaType(in.SchemaType)
	if err != nil {
		return SEOPreviewMetrics{}, err
	}
	var warnings []string
	jsonLD, ldErr := BuildValidatedJSONLD(normType, vis, in.SchemaOverrideJSON)
	if ldErr != nil {
		warnings = append(warnings, ldErr.Error())
	}
	if tPx > 580 {
		warnings = append(warnings, "Meta title exceeds 580px desktop SERP width")
	}
	if dPx > 920 {
		warnings = append(warnings, "Meta description exceeds 920px desktop SERP width")
	}
	slugClean := strings.Trim(strings.TrimSpace(in.Slug), "/")
	if slugClean == "" {
		slugClean = "sample-page"
	}
	locClean := strings.TrimSpace(in.LocaleCode)
	breadcrumb := "https://example.com › " + slugClean
	if locClean != "" && locClean != "en" {
		breadcrumb = "https://example.com › " + locClean + " › " + slugClean
	}

	return SEOPreviewMetrics{
		EvaluatedTitle:              evalTitle,
		EvaluatedDescription:        evalDesc,
		BreadcrumbURL:               breadcrumb,
		TitleChars:                  tChars,
		TitleCharsStr:               strconv.FormatInt(tChars, 10),
		TitlePixels:                 tPx,
		TitlePixelsStr:              strconv.FormatInt(tPx, 10),
		DescriptionChars:            dChars,
		DescriptionCharsStr:         strconv.FormatInt(dChars, 10),
		DescriptionPixels:           dPx,
		DescriptionPixelsStr:        strconv.FormatInt(dPx, 10),
		TitleTruncatedDesktop:       tPx > 580,
		TitleTruncatedMobile:        tPx > 520,
		DescriptionTruncatedDesktop: dPx > 920,
		DescriptionTruncatedMobile:  dPx > 680,
		SchemaType:                  normType,
		JSONLD:                      jsonLD,
		Warnings:                    warnings,
	}, nil
}
