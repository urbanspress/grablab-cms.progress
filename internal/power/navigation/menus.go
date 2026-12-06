// What this file does: Implements Milestone 5D nested menu tree validation (depth <= 3, cycle-checked), server-side Conditional Visibility pruning, and zero-<div> semantic HTML5 <nav> rendering.
// What happens if deleted: Pure-Go menu tree validation, conditional visibility pruning, and semantic <nav> rendering for Milestone 5D fail.

package navigation

import (
	"encoding/json"
	"errors"
	"html"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"github.com/urbanspress/grablab-cms/internal/nextgen/visibility"
)

const (
	// MaxMenuDepthZeroBased bounds nested navigation trees to depths 0, 1, 2, 3 (4 total levels).
	MaxMenuDepthZeroBased int64 = 3
	MaxMenuItemsPerMenu         = 200
)

var (
	menuSlugRe = regexp.MustCompile(`^[a-z0-9-]{2,80}$`)
	cssClassRe = regexp.MustCompile(`^[A-Za-z0-9 _-]{0,120}$`)

	ErrMenuCycle       = errors.New("cycle detected in menu hierarchy")
	ErrMenuDepth       = errors.New("menu nesting depth exceeds maximum of 3 nested levels (4 total tiers)")
	ErrInvalidMenuItem = errors.New("invalid menu item")
)

// Menu models a cms_menus row with ADR-025c base-10 wire strings.
type Menu struct {
	ID           string  `json:"id"`
	Slug         string  `json:"slug"`
	Name         string  `json:"name"`
	Location     *string `json:"location,omitempty"`
	Description  string  `json:"description"`
	CreatedAtMs  int64   `json:"created_at_ms"`
	CreatedAtStr string  `json:"created_at_ms_str"`
	UpdatedAtMs  int64   `json:"updated_at_ms"`
	UpdatedAtStr string  `json:"updated_at_ms_str"`
}

// MenuItem models a cms_menu_items row with ADR-025c base-10 wire strings.
type MenuItem struct {
	ID                  string              `json:"id"`
	MenuID              string              `json:"menu_id"`
	ParentID            *string             `json:"parent_id,omitempty"`
	ParentKey           string              `json:"parent_key,omitempty"`
	ClientKey           string              `json:"client_key,omitempty"`
	Label               string              `json:"label"`
	LinkType            string              `json:"link_type"`
	EntryID             *int64              `json:"entry_id,omitempty"`
	EntryIDStr          string              `json:"entry_id_str,omitempty"`
	TargetURL           string              `json:"target_url"`
	OpenInNewTab        bool                `json:"open_in_new_tab"`
	CSSClass            string              `json:"css_class"`
	VisibilityRules     *visibility.Ruleset `json:"visibility_rules,omitempty"`
	VisibilityRulesJSON string              `json:"visibility_rules_json"`
	SortOrder           int64               `json:"sort_order"`
	SortOrderStr        string              `json:"sort_order_str"`
	CreatedAtMs         int64               `json:"created_at_ms"`
	CreatedAtStr        string              `json:"created_at_ms_str"`
	UpdatedAtMs         int64               `json:"updated_at_ms"`
	UpdatedAtStr        string              `json:"updated_at_ms_str"`
}

// EntryTarget describes a referenced CMS entry for dynamic menu URL resolution.
type EntryTarget struct {
	ID       int64
	FullPath string
	Status   string
}

// FormTarget describes a referenced Milestone 5A form for menu URL resolution.
type FormTarget struct {
	Slug   string
	Status string
}

// ResolvedMenuNode represents a server-evaluated, visibility-pruned navigation item.
type ResolvedMenuNode struct {
	ID           string             `json:"id"`
	Label        string             `json:"label"`
	LinkType     string             `json:"link_type"`
	URL          string             `json:"url"`
	OpenInNewTab bool               `json:"open_in_new_tab"`
	CSSClass     string             `json:"css_class"`
	SortOrder    int64              `json:"sort_order"`
	SortOrderStr string             `json:"sort_order_str"`
	Depth        int64              `json:"depth"`
	DepthStr     string             `json:"depth_str"`
	Children     []ResolvedMenuNode `json:"children"`
}

// ValidateMenuSlug validates a menu slug (`^[a-z0-9-]{2,80}$`).
func ValidateMenuSlug(raw string) (string, error) {
	s := strings.ToLower(strings.TrimSpace(raw))
	if !menuSlugRe.MatchString(s) {
		return "", errors.New("menu slug must match ^[a-z0-9-]{2,80}$")
	}
	return s, nil
}

// ValidateMenuLocation validates optional menu slot (`primary`, `footer`, `mobile`, `sidebar`, or nil/empty).
func ValidateMenuLocation(raw string) (*string, error) {
	s := strings.ToLower(strings.TrimSpace(raw))
	if s == "" {
		return nil, nil
	}
	switch s {
	case "primary", "footer", "mobile", "sidebar":
		return &s, nil
	default:
		return nil, errors.New("menu location must be primary, footer, mobile, sidebar, or empty")
	}
}

// ValidateMenuTargetURL enforces safe relative or http(s)/mailto links (blocking javascript:/data:/vbscript:/protocol-relative //).
func ValidateMenuTargetURL(raw string) (string, error) {
	u := strings.TrimSpace(raw)
	if u == "" {
		return "", errors.New("target_url is required")
	}
	for _, bad := range []string{"\r", "\n", "\x00", "\\"} {
		if strings.Contains(u, bad) {
			return "", errors.New("target_url contains forbidden characters")
		}
	}
	if strings.HasPrefix(u, "//") {
		return "", errors.New("protocol-relative target_url is forbidden")
	}
	if strings.HasPrefix(u, "/") {
		return u, nil
	}
	parsed, err := url.Parse(u)
	if err != nil {
		return "", errors.New("invalid target_url")
	}
	scheme := strings.ToLower(strings.TrimSpace(parsed.Scheme))
	if scheme != "https" && scheme != "http" && scheme != "mailto" {
		return "", errors.New("target_url scheme must be https, http, mailto, or relative /path")
	}
	if (scheme == "https" || scheme == "http") && strings.TrimSpace(parsed.Host) == "" {
		return "", errors.New("absolute target_url must include host")
	}
	return u, nil
}

// NormalizeMenuLinkType validates and normalizes link_type (`external` aliases to `custom`).
func NormalizeMenuLinkType(raw string) (string, error) {
	lt := strings.ToLower(strings.TrimSpace(raw))
	if lt == "external" {
		lt = "custom"
	}
	switch lt {
	case "entry", "custom", "taxonomy", "form":
		return lt, nil
	default:
		return "", errors.New("link_type must be entry, custom, taxonomy, or form")
	}
}

// ValidateMenuItems validates labels, link types, target URLs, visibility rules, cycle-freedom, and depth <= 3 (0-indexed).
func ValidateMenuItems(items []MenuItem) ([]MenuItem, error) {
	if len(items) > MaxMenuItemsPerMenu {
		return nil, errors.New("menu exceeds maximum of 200 items")
	}
	out := make([]MenuItem, 0, len(items))
	byKey := make(map[string]MenuItem, len(items))

	for i, it := range items {
		lbl := strings.TrimSpace(it.Label)
		if lbl == "" || len(lbl) > 160 {
			return nil, errors.New("every menu item requires a 1..160 char label")
		}
		lt, err := NormalizeMenuLinkType(it.LinkType)
		if err != nil {
			return nil, err
		}
		css := strings.TrimSpace(it.CSSClass)
		if !cssClassRe.MatchString(css) {
			return nil, errors.New("invalid css_class on menu item")
		}
		target := strings.TrimSpace(it.TargetURL)
		switch lt {
		case "entry":
			if it.EntryID == nil || *it.EntryID <= 0 {
				return nil, errors.New("entry_id is required when link_type is entry")
			}
		case "custom", "taxonomy", "form":
			safeTarget, err := ValidateMenuTargetURL(target)
			if err != nil {
				return nil, err
			}
			target = safeTarget
		}

		visJSON := "{}"
		var rulesPtr *visibility.Ruleset
		if it.VisibilityRules != nil {
			if _, err := visibility.Evaluate(it.VisibilityRules, visibility.Context{}); err != nil {
				return nil, err
			}
			rawB, err := json.Marshal(it.VisibilityRules)
			if err != nil {
				return nil, err
			}
			visJSON = string(rawB)
			rulesPtr = it.VisibilityRules
		} else if trimmed := strings.TrimSpace(it.VisibilityRulesJSON); trimmed != "" && trimmed != "{}" {
			var parsed visibility.Ruleset
			if err := json.Unmarshal([]byte(trimmed), &parsed); err != nil {
				return nil, errors.New("visibility_rules_json must be valid JSON")
			}
			if _, err := visibility.Evaluate(&parsed, visibility.Context{}); err != nil {
				return nil, err
			}
			visJSON = trimmed
			rulesPtr = &parsed
		}

		key := strings.TrimSpace(it.ClientKey)
		if key == "" {
			key = strings.TrimSpace(it.ID)
		}
		if key == "" {
			key = "idx:" + strconv.Itoa(i)
		}
		if _, dup := byKey[key]; dup {
			return nil, errors.New("duplicate menu item key")
		}
		parentKey := strings.TrimSpace(it.ParentKey)
		if parentKey == "" && it.ParentID != nil {
			parentKey = strings.TrimSpace(*it.ParentID)
		}

		norm := it
		norm.ClientKey = key
		norm.ParentKey = parentKey
		norm.Label = lbl
		norm.LinkType = lt
		norm.TargetURL = target
		norm.CSSClass = css
		norm.VisibilityRules = rulesPtr
		norm.VisibilityRulesJSON = visJSON
		if norm.SortOrder < 0 {
			norm.SortOrder = int64(i)
		}
		norm.SortOrderStr = strconv.FormatInt(norm.SortOrder, 10)
		if norm.EntryID != nil {
			norm.EntryIDStr = strconv.FormatInt(*norm.EntryID, 10)
		}
		out = append(out, norm)
		byKey[key] = norm
	}

	for _, it := range out {
		var depth int64
		cur := it
		seen := map[string]bool{it.ClientKey: true}
		for cur.ParentKey != "" {
			if seen[cur.ParentKey] {
				return nil, ErrMenuCycle
			}
			parent, ok := byKey[cur.ParentKey]
			if !ok {
				return nil, errors.New("parent menu item missing from menu")
			}
			seen[cur.ParentKey] = true
			depth++
			if depth > MaxMenuDepthZeroBased {
				return nil, ErrMenuDepth
			}
			cur = parent
		}
	}

	return out, nil
}

// ResolveMenuTree evaluates conditional visibility server-side and returns a depth <= 3 nested tree.
// Hidden items and their entire descendant subtrees are pruned before HTML emission.
func ResolveMenuTree(items []MenuItem, entryTargets map[int64]EntryTarget, formTargets map[string]FormTarget, visCtx visibility.Context, includeUnpublished bool) ([]ResolvedMenuNode, error) {
	sorted := make([]MenuItem, len(items))
	copy(sorted, items)
	sort.SliceStable(sorted, func(i, j int) bool {
		if sorted[i].SortOrder != sorted[j].SortOrder {
			return sorted[i].SortOrder < sorted[j].SortOrder
		}
		return sorted[i].ID < sorted[j].ID
	})

	byParent := make(map[string][]MenuItem)
	for _, it := range sorted {
		pk := ""
		if it.ParentID != nil {
			pk = strings.TrimSpace(*it.ParentID)
		}
		byParent[pk] = append(byParent[pk], it)
	}

	var build func(parentID string, depth int64, seen map[string]bool) ([]ResolvedMenuNode, error)
	build = func(parentID string, depth int64, seen map[string]bool) ([]ResolvedMenuNode, error) {
		if depth > MaxMenuDepthZeroBased {
			return []ResolvedMenuNode{}, nil
		}
		childrenRaw := byParent[parentID]
		if len(childrenRaw) == 0 {
			return []ResolvedMenuNode{}, nil
		}
		out := make([]ResolvedMenuNode, 0, len(childrenRaw))
		for _, it := range childrenRaw {
			if seen[it.ID] {
				return nil, ErrMenuCycle
			}

			// 1. Evaluate server-side conditional visibility first; omit item & subtree when hidden.
			if !includeUnpublished {
				var rs *visibility.Ruleset
				if it.VisibilityRules != nil {
					rs = it.VisibilityRules
				} else if trimmed := strings.TrimSpace(it.VisibilityRulesJSON); trimmed != "" && trimmed != "{}" {
					var parsed visibility.Ruleset
					if err := json.Unmarshal([]byte(trimmed), &parsed); err != nil {
						continue
					}
					rs = &parsed
				}
				if rs != nil {
					visible, err := visibility.Evaluate(rs, visCtx)
					if err != nil || !visible {
						continue
					}
				}
			}

			// 2. Resolve dynamic link URL and enforce published state for entry/form targets.
			resolvedURL := ""
			switch it.LinkType {
			case "entry":
				if it.EntryID == nil {
					continue
				}
				et, ok := entryTargets[*it.EntryID]
				if !ok || (!includeUnpublished && strings.ToLower(strings.TrimSpace(et.Status)) != "published") {
					if !includeUnpublished {
						continue
					}
					resolvedURL = it.TargetURL
				} else {
					resolvedURL = et.FullPath
				}
			case "form":
				safeURL, err := ValidateMenuTargetURL(it.TargetURL)
				if err != nil {
					continue
				}
				if !includeUnpublished && len(formTargets) > 0 {
					slug := strings.TrimPrefix(safeURL, "/forms/")
					slug = strings.Trim(slug, "/")
					if ft, exists := formTargets[slug]; exists && ft.Status != "published" {
						continue
					}
				}
				resolvedURL = safeURL
			case "custom", "taxonomy":
				safeURL, err := ValidateMenuTargetURL(it.TargetURL)
				if err != nil {
					continue
				}
				resolvedURL = safeURL
			default:
				continue
			}

			if resolvedURL == "" && !includeUnpublished {
				continue
			}

			nextSeen := make(map[string]bool, len(seen)+1)
			for k, v := range seen {
				nextSeen[k] = v
			}
			nextSeen[it.ID] = true

			kids, err := build(it.ID, depth+1, nextSeen)
			if err != nil {
				return nil, err
			}

			out = append(out, ResolvedMenuNode{
				ID:           it.ID,
				Label:        it.Label,
				LinkType:     it.LinkType,
				URL:          resolvedURL,
				OpenInNewTab: it.OpenInNewTab,
				CSSClass:     it.CSSClass,
				SortOrder:    it.SortOrder,
				SortOrderStr: strconv.FormatInt(it.SortOrder, 10),
				Depth:        depth,
				DepthStr:     strconv.FormatInt(depth, 10),
				Children:     kids,
			})
		}
		return out, nil
	}

	return build("", 0, map[string]bool{})
}

// RenderSemanticNavHTML emits pure semantic <nav><ul><li><a> HTML with zero <div> and zero inline style="".
func RenderSemanticNavHTML(menu Menu, nodes []ResolvedMenuNode, currentPath string) string {
	loc := "primary"
	if menu.Location != nil && strings.TrimSpace(*menu.Location) != "" {
		loc = strings.TrimSpace(*menu.Location)
	}
	label := strings.TrimSpace(menu.Name)
	if label == "" {
		label = "Site navigation"
	}
	curNorm := NormalizePath(currentPath)

	var renderList func(items []ResolvedMenuNode, depth int64) string
	renderList = func(items []ResolvedMenuNode, depth int64) string {
		if len(items) == 0 || depth > MaxMenuDepthZeroBased {
			return ""
		}
		var b strings.Builder
		b.WriteString("<ul>")
		for _, n := range items {
			href := n.URL
			if href == "" {
				href = "#"
			}
			b.WriteString(`<li><a href="`)
			b.WriteString(html.EscapeString(href))
			b.WriteString(`"`)
			if NormalizePath(href) == curNorm {
				b.WriteString(` aria-current="page"`)
			}
			if n.OpenInNewTab {
				b.WriteString(` target="_blank" rel="noopener noreferrer"`)
			}
			if n.CSSClass != "" {
				b.WriteString(` class="`)
				b.WriteString(html.EscapeString(n.CSSClass))
				b.WriteString(`"`)
			}
			b.WriteString(`>`)
			b.WriteString(html.EscapeString(n.Label))
			b.WriteString(`</a>`)
			b.WriteString(renderList(n.Children, depth+1))
			b.WriteString(`</li>`)
		}
		b.WriteString("</ul>")
		return b.String()
	}

	var out strings.Builder
	out.WriteString(`<nav class="cms-nav cms-nav-`)
	out.WriteString(html.EscapeString(loc))
	out.WriteString(`" aria-label="`)
	out.WriteString(html.EscapeString(label))
	out.WriteString(`">`)
	out.WriteString(renderList(nodes, 0))
	out.WriteString(`</nav>`)
	return out.String()
}
