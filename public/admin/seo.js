// What this file does: Implements Milestone 5E's 3-Pane Wix Studio SEO & Localization Workbench (/admin/seo & /admin/locales) with side-by-side translation editor, live Desktop/Mobile Google Search Snippet Preview Card, <progress> width meters, and XSS-safe JSON-LD studio (divCount === 0, innerHTMLWriteCount === 0, zero inline style="").
// What happens if deleted: GrabLab CMS Admin stops rendering /admin/seo, /admin/locales, and the live Google SERP + i18n translation workbench.

import { setSafeText } from "../grex/grex.js";
import { createCmsIcon } from "./icons.js";

function el(doc, tag, attrs = {}, text = null) {
  if (String(tag).toLowerCase() === "div") {
    throw new Error("Wrapper <div> elements are strictly forbidden in GrabLab Admin.");
  }
  const node = doc.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (String(k).toLowerCase() === "style") {
      throw new Error('Inline style="" attributes are strictly forbidden in GrabLab Admin.');
    }
    if (v !== undefined && v !== null) {
      node.setAttribute(k, String(v));
    }
  }
  if (text !== null && text !== undefined) {
    setSafeText(node, String(text));
  }
  return node;
}

function clearEl(node) {
  while (node && node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function openDrawer(dlg, triggerBtn) {
  if (!dlg) return;
  dlg.__restoreFocusEl = triggerBtn || null;
  if (typeof dlg.showModal === "function") {
    dlg.showModal();
  } else {
    dlg.open = true;
    dlg.setAttribute("open", "");
  }
  const closeBtn = dlg.querySelector(".cms-drawer-close");
  if (closeBtn && typeof closeBtn.focus === "function") {
    closeBtn.focus();
  }
}

function closeDrawer(dlg) {
  if (!dlg) return;
  if (typeof dlg.close === "function") {
    dlg.close();
  } else {
    dlg.open = false;
    dlg.removeAttribute("open");
  }
  const target = dlg.__restoreFocusEl;
  dlg.__restoreFocusEl = null;
  if (target && typeof target.focus === "function") {
    target.focus();
  }
}

function estimatePixelsLocal(txt) {
  let px = 0;
  for (const ch of String(txt || "")) {
    if ("ilIjtf.,:;!|'\" ".includes(ch)) px += 4;
    else if ("MWmw@#%&".includes(ch)) px += 11;
    else if (ch >= "A" && ch <= "Z") px += 9;
    else px += 8;
  }
  return px;
}

function statusPillClass(status) {
  const s = String(status || "draft").toLowerCase();
  if (s === "published") return "cms-status-pill cms-status-pill--published";
  if (s === "needs_update") return "cms-status-pill cms-status-pill--review";
  if (s === "in_review") return "cms-status-pill cms-status-pill--scheduled";
  return "cms-status-pill";
}

/**
 * Mount the 3-Pane Wix Studio SEO & Localization Workbench (/admin/seo & /admin/locales).
 */
export function mountSEOStudio(root, api, role = "admin", opts = {}) {
  const doc = opts.doc || globalThis.document;
  clearEl(root);

  if (role !== "admin" && role !== "editor") {
    root.appendChild(el(doc, "p", { class: "cms-alert cms-alert-error", role: "alert" }, "SEO & Localization Studio requires Admin or Editor access."));
    return { dispose() {} };
  }

  const state = {
    locales: [],
    templates: [],
    entries: [],
    localizations: [],
    selectedEntryId: null,
    selectedLocaleCode: "es",
    serpMode: "desktop",
    robotsTxt: "",
    canonicalOrigin: "",
    sitemapUrlCountStr: "0",
    sitemapPageCountStr: "1",
    lastPreview: null,
  };

  const shell = el(doc, "section", { class: "cms-polaris-shell" });
  const alertBox = el(doc, "p", { class: "cms-alert", role: "status", hidden: "" });
  shell.appendChild(alertBox);

  const showMsg = (msg, isError = false) => {
    if (!msg) {
      alertBox.setAttribute("hidden", "");
      setSafeText(alertBox, "");
      return;
    }
    alertBox.className = isError ? "cms-alert cms-alert-error" : "cms-alert cms-alert-ok";
    alertBox.setAttribute("role", isError ? "alert" : "status");
    alertBox.removeAttribute("hidden");
    setSafeText(alertBox, msg);
  };

  // Top Polaris Toolbar
  const topBar = el(doc, "header", { class: "cms-bento-toolbar" });
  const topCopy = el(doc, "section", { class: "cms-bento-toolbar-copy" });
  topCopy.appendChild(el(doc, "h2", { class: "cms-section-title" }, opts.initialFocus === "locales" ? "Locales & Multi-Language Workbench" : "SEO Studio & Multi-Language Workbench"));
  topCopy.appendChild(el(doc, "p", { class: "cms-muted" }, "Manage BCP-47 languages, side-by-side translations, live Desktop/Mobile Google SERP snippets, JSON-LD schemas, and sitemaps."));
  topBar.appendChild(topCopy);

  const topActions = el(doc, "section", { class: "cms-menu-toolbar-actions" });
  const addLocaleBtn = el(doc, "button", { type: "button", class: "cms-btn-secondary cms-btn-with-icon", id: "cms-add-locale-btn" });
  addLocaleBtn.appendChild(createCmsIcon("globe", { doc }));
  addLocaleBtn.appendChild(el(doc, "span", {}, "Add Language"));
  if (role !== "admin") {
    addLocaleBtn.setAttribute("disabled", "");
  }

  const tmplBtn = el(doc, "button", { type: "button", class: "cms-btn-secondary cms-btn-with-icon", id: "cms-seo-templates-btn" });
  tmplBtn.appendChild(createCmsIcon("sliders", { doc }));
  tmplBtn.appendChild(el(doc, "span", {}, "Templates & robots.txt"));

  const saveLocBtn = el(doc, "button", { type: "button", class: "cms-btn-primary cms-btn-with-icon", id: "cms-save-localization-btn" });
  saveLocBtn.appendChild(createCmsIcon("check", { doc }));
  saveLocBtn.appendChild(el(doc, "span", {}, "Save Translation"));

  topActions.append(addLocaleBtn, tmplBtn, saveLocBtn);
  topBar.appendChild(topActions);
  shell.appendChild(topBar);

  // KPI Bento Strip
  const kpiStrip = el(doc, "section", { class: "cms-kpi-bento-grid", "aria-label": "SEO and Localization metrics" });
  shell.appendChild(kpiStrip);

  // 3-Pane Wix Studio Workbench
  const workbench = el(doc, "main", { class: "cms-studio-workbench", "aria-label": "3-Pane SEO and Localization Studio" });

  // LEFT PANE: Active Locales, Entries Selector & Sitemap Health
  const leftPane = el(doc, "aside", { class: "cms-bento-card cms-studio-palette", "aria-label": "Components and Outline" });
  leftPane.appendChild(el(doc, "h3", { class: "cms-card-title" }, "Active Languages"));
  const localesListEl = el(doc, "ul", { class: "cms-palette-list", id: "cms-locales-list" });
  leftPane.appendChild(localesListEl);

  leftPane.appendChild(el(doc, "h3", { class: "cms-card-title cms-mt-section" }, "Entries to Localize"));
  const entriesListEl = el(doc, "ul", { class: "cms-palette-list", id: "cms-seo-entries-list" });
  leftPane.appendChild(entriesListEl);

  const sitemapCard = el(doc, "article", { class: "cms-form-item cms-mt-section" });
  sitemapCard.appendChild(el(doc, "strong", {}, "Sitemap & Crawlers"));
  const sitemapLinks = el(doc, "p", { class: "cms-menu-item-meta" });
  sitemapLinks.append(
    el(doc, "a", { href: "/sitemap.xml", target: "_blank", rel: "noopener", class: "cms-btn-secondary cms-btn-sm" }, "sitemap.xml"),
    el(doc, "a", { href: "/robots.txt", target: "_blank", rel: "noopener", class: "cms-btn-secondary cms-btn-sm" }, "robots.txt")
  );
  sitemapCard.appendChild(sitemapLinks);
  leftPane.appendChild(sitemapCard);

  // CENTER PANE: Live Google Search Snippet Preview Card + Side-by-Side Translation Editor
  const centerPane = el(doc, "section", { class: "cms-bento-card cms-studio-canvas", "aria-label": "Live Interactive Preview" });

  const serpHead = el(doc, "header", { class: "cms-canvas-head" });
  serpHead.appendChild(el(doc, "h3", { class: "cms-card-title" }, "Google Search Snippet Preview"));
  const modeGrp = el(doc, "nav", { class: "cms-menu-preview-controls", role: "group", "aria-label": "Preview device width" });
  const deskBtn = el(doc, "button", { type: "button", class: "cms-filter-pill is-active", id: "cms-serp-desktop-btn", "aria-pressed": "true" });
  deskBtn.append(createCmsIcon("monitor", { doc }), el(doc, "span", {}, "Desktop"));
  const mobBtn = el(doc, "button", { type: "button", class: "cms-filter-pill", id: "cms-serp-mobile-btn", "aria-pressed": "false" });
  mobBtn.append(createCmsIcon("smartphone", { doc }), el(doc, "span", {}, "Mobile"));
  const runPreviewBtn = el(doc, "button", { type: "button", class: "cms-btn-secondary cms-btn-sm", id: "cms-run-seo-preview-btn" }, "Evaluate Server Preview");
  modeGrp.append(deskBtn, mobBtn, runPreviewBtn);
  serpHead.appendChild(modeGrp);
  centerPane.appendChild(serpHead);

  const serpCard = el(doc, "article", { class: "cms-serp-preview", id: "cms-serp-preview-card", "data-serp-mode": "desktop" });
  const serpBreadcrumb = el(doc, "p", { class: "cms-serp-breadcrumb", id: "cms-serp-breadcrumb" }, "https://example.com › es › about");
  const serpTitle = el(doc, "h4", { class: "cms-serp-title", id: "cms-serp-title" }, "About GrabLab CMS");
  const serpDesc = el(doc, "p", { class: "cms-serp-description", id: "cms-serp-description" }, "Learn about GrabLab CMS.");
  const serpWarn = el(doc, "p", { class: "cms-alert cms-alert-error", id: "cms-serp-warnings", hidden: "", role: "status" });
  serpCard.append(serpBreadcrumb, serpTitle, serpDesc, serpWarn);

  // Semantic <progress> SERP pixel/char meters (tabular-nums)
  const metersWrap = el(doc, "section", { class: "cms-serp-meters" });
  const titleMeterRow = el(doc, "p", { class: "cms-serp-meter-row" });
  const titleMeterOut = el(doc, "output", { class: "cms-tabular-nums", id: "cms-serp-title-meter-out" }, "Title: 0 chars / 0 px (580 px max)");
  const titleMeterProg = el(doc, "progress", { class: "cms-serp-progress", id: "cms-serp-title-progress", max: "580", value: "0" });
  titleMeterRow.append(titleMeterOut, titleMeterProg);

  const descMeterRow = el(doc, "p", { class: "cms-serp-meter-row" });
  const descMeterOut = el(doc, "output", { class: "cms-tabular-nums", id: "cms-serp-desc-meter-out" }, "Description: 0 chars / 0 px (920 px max)");
  const descMeterProg = el(doc, "progress", { class: "cms-serp-progress", id: "cms-serp-desc-progress", max: "920", value: "0" });
  descMeterRow.append(descMeterOut, descMeterProg);
  metersWrap.append(titleMeterRow, descMeterRow);
  serpCard.appendChild(metersWrap);
  centerPane.appendChild(serpCard);

  // Side-by-Side Translation Editor
  const i18nHead = el(doc, "header", { class: "cms-inbox-head cms-mt-section" });
  i18nHead.appendChild(el(doc, "h3", { class: "cms-card-title" }, "Side-by-Side Translation Editor"));
  const activeLocalePill = el(doc, "span", { class: "cms-status-pill", id: "cms-target-locale-pill" }, "Target: es");
  i18nHead.appendChild(activeLocalePill);
  centerPane.appendChild(i18nHead);

  const sideBySide = el(doc, "section", { class: "cms-i18n-side-by-side" });
  const sourceCol = el(doc, "article", { class: "cms-i18n-source-col", "aria-label": "Default locale reference" });
  sourceCol.appendChild(el(doc, "h4", { class: "cms-card-title" }, "Default Source (Read-Only)"));
  const srcPathEl = el(doc, "p", { class: "cms-mono cms-muted", id: "cms-i18n-src-path" }, "/about");
  const srcTitleEl = el(doc, "p", { id: "cms-i18n-src-title" }, "Select an entry");
  const srcMetaEl = el(doc, "p", { class: "cms-muted", id: "cms-i18n-src-meta" }, "");
  const srcBodyEl = el(doc, "pre", { class: "cms-i18n-source-body", id: "cms-i18n-src-body" }, "");
  sourceCol.append(srcPathEl, srcTitleEl, srcMetaEl, srcBodyEl);

  const targetForm = el(doc, "form", { class: "cms-i18n-target-col", id: "cms-i18n-target-form" });
  const targetTitleRow = el(doc, "header", { class: "cms-inbox-head" });
  targetTitleRow.appendChild(el(doc, "h4", { class: "cms-card-title" }, "Target Translation"));
  const driftPill = el(doc, "span", { class: "cms-status-pill", id: "cms-i18n-status-pill" }, "draft");
  targetTitleRow.appendChild(driftPill);
  targetForm.appendChild(targetTitleRow);

  const locSelect = el(doc, "select", { id: "cms-loc-target-select", "aria-label": "Target Language" });
  const slugIn = el(doc, "input", { type: "text", id: "cms-loc-slug", required: "", placeholder: "acerca-de" });
  const titleIn = el(doc, "input", { type: "text", id: "cms-loc-title", required: "", placeholder: "Localized Title" });
  const metaTitleIn = el(doc, "input", { type: "text", id: "cms-loc-meta-title", placeholder: "SEO Meta Title" });
  const metaDescIn = el(doc, "textarea", { id: "cms-loc-meta-desc", rows: "2", placeholder: "SEO Meta Description" });
  const bodyIn = el(doc, "textarea", { id: "cms-loc-body", rows: "4", placeholder: "Localized semantic HTML or content" });
  const statusSel = el(doc, "select", { id: "cms-loc-status", "aria-label": "Translation Status" });
  for (const [sv, sl] of [["draft", "Draft"], ["in_review", "In Review"], ["published", "Published"], ["needs_update", "Needs Update"]]) {
    statusSel.appendChild(el(doc, "option", { value: sv }, sl));
  }

  targetForm.append(
    el(doc, "label", { for: "cms-loc-target-select" }, "Target Language"),
    locSelect,
    el(doc, "label", { for: "cms-loc-slug" }, "Localized Slug"),
    slugIn,
    el(doc, "label", { for: "cms-loc-title" }, "Localized Title"),
    titleIn,
    el(doc, "label", { for: "cms-loc-meta-title" }, "Meta Title"),
    metaTitleIn,
    el(doc, "label", { for: "cms-loc-meta-desc" }, "Meta Description"),
    metaDescIn,
    el(doc, "label", { for: "cms-loc-body" }, "Localized Body"),
    bodyIn,
    el(doc, "label", { for: "cms-loc-status" }, "Translation Status"),
    statusSel
  );

  sideBySide.append(sourceCol, targetForm);
  centerPane.appendChild(sideBySide);

  // JSON-LD Live Code Preview
  const jsonLdDetails = el(doc, "details", { class: "cms-mt-section", open: "" });
  const jsonLdSummary = el(doc, "summary", { class: "cms-card-title" }, "Validated JSON-LD Schema Output (XSS-Safe)");
  const jsonLdPre = el(doc, "pre", { class: "cms-jsonld-pre" });
  const jsonLdCode = el(doc, "code", { id: "cms-jsonld-code" }, "{}");
  jsonLdPre.appendChild(jsonLdCode);
  jsonLdDetails.append(jsonLdSummary, jsonLdPre);
  centerPane.appendChild(jsonLdDetails);

  // RIGHT PANE: Contextual SEO & Schema Property Inspector
  const rightPane = el(doc, "aside", { class: "cms-bento-card cms-studio-inspector", "aria-label": "Property Inspector" });
  const inspFs = el(doc, "fieldset", { class: "cms-inspector-fieldset" });
  inspFs.appendChild(el(doc, "legend", {}, "SEO & Schema Inspector"));

  const canonIn = el(doc, "input", { type: "text", id: "cms-loc-canonical", placeholder: "Leave empty for self-canonical" });
  const robotsSel = el(doc, "select", { id: "cms-loc-robots" });
  for (const rv of ["index,follow", "noindex,follow", "index,nofollow", "noindex,nofollow"]) {
    robotsSel.appendChild(el(doc, "option", { value: rv }, rv));
  }
  const ogMediaIn = el(doc, "input", { type: "number", id: "cms-loc-og-media", min: "1", placeholder: "Optional Media ID (5C Vault)" });
  const schemaSel = el(doc, "select", { id: "cms-loc-schema-type" });
  for (const st of ["Article", "Product", "Book", "FAQPage", "None"]) {
    schemaSel.appendChild(el(doc, "option", { value: st }, st));
  }
  const faqQIn = el(doc, "input", { type: "text", id: "cms-loc-faq-q", placeholder: "FAQ Question (for FAQPage schema)" });
  const faqAIn = el(doc, "textarea", { id: "cms-loc-faq-a", rows: "2", placeholder: "FAQ Answer (must match visible content)" });

  inspFs.append(
    el(doc, "label", { for: "cms-loc-canonical" }, "Canonical URL Override"),
    canonIn,
    el(doc, "label", { for: "cms-loc-robots" }, "Robots Directive"),
    robotsSel,
    el(doc, "label", { for: "cms-loc-og-media" }, "OG Image Media ID"),
    ogMediaIn,
    el(doc, "label", { for: "cms-loc-schema-type" }, "Structured JSON-LD Type"),
    schemaSel,
    el(doc, "label", { for: "cms-loc-faq-q" }, "FAQ Question"),
    faqQIn,
    el(doc, "label", { for: "cms-loc-faq-a" }, "FAQ Answer"),
    faqAIn
  );
  rightPane.appendChild(inspFs);

  workbench.append(leftPane, centerPane, rightPane);
  shell.appendChild(workbench);

  // Slide-Over <dialog> Drawer 1: Add Locale
  const localeDlg = el(doc, "dialog", { class: "cms-drawer", id: "cms-locale-drawer", "aria-labelledby": "cms-locale-drawer-title" });
  const ldHead = el(doc, "header", { class: "cms-drawer-head" });
  ldHead.appendChild(el(doc, "h3", { id: "cms-locale-drawer-title" }, "Add BCP-47 Language"));
  const ldClose = el(doc, "button", { type: "button", class: "cms-btn-secondary cms-btn-sm cms-drawer-close", "aria-label": "Close add language drawer" }, "Close");
  ldHead.appendChild(ldClose);
  const ldForm = el(doc, "form", { class: "cms-drawer-body", method: "dialog", id: "cms-add-locale-form" });
  const ldCodeIn = el(doc, "input", { type: "text", id: "cms-new-locale-code", required: "", placeholder: "es, fr, de, pt-BR, ar" });
  const ldLabelIn = el(doc, "input", { type: "text", id: "cms-new-locale-label", required: "", placeholder: "Spanish" });
  const ldNativeIn = el(doc, "input", { type: "text", id: "cms-new-locale-native", placeholder: "Espanol" });
  const ldPrefixIn = el(doc, "input", { type: "text", id: "cms-new-locale-prefix", placeholder: "es (auto from code)" });
  const ldRtlLbl = el(doc, "label", { class: "cms-check-row" });
  const ldRtlChk = el(doc, "input", { type: "checkbox", id: "cms-new-locale-rtl" });
  ldRtlLbl.append(ldRtlChk, el(doc, "span", {}, "Right-to-Left (RTL) script (sets dir=\"rtl\")"));
  const ldActions = el(doc, "section", { class: "cms-drawer-actions" });
  ldActions.appendChild(el(doc, "button", { type: "submit", class: "cms-btn-primary", id: "cms-create-locale-submit" }, "Create Language"));
  ldForm.append(
    el(doc, "label", { for: "cms-new-locale-code" }, "BCP-47 Locale Code"),
    ldCodeIn,
    el(doc, "label", { for: "cms-new-locale-label" }, "Display Label"),
    ldLabelIn,
    el(doc, "label", { for: "cms-new-locale-native" }, "Native Label"),
    ldNativeIn,
    el(doc, "label", { for: "cms-new-locale-prefix" }, "URL Prefix"),
    ldPrefixIn,
    ldRtlLbl,
    ldActions
  );
  localeDlg.append(ldHead, ldForm);
  shell.appendChild(localeDlg);

  // Slide-Over <dialog> Drawer 2: SEO Templates & robots.txt
  const tmplDlg = el(doc, "dialog", { class: "cms-drawer", id: "cms-templates-drawer", "aria-labelledby": "cms-templates-drawer-title" });
  const tdHead = el(doc, "header", { class: "cms-drawer-head" });
  tdHead.appendChild(el(doc, "h3", { id: "cms-templates-drawer-title" }, "SEO Templates & robots.txt"));
  const tdClose = el(doc, "button", { type: "button", class: "cms-btn-secondary cms-btn-sm cms-drawer-close", "aria-label": "Close templates drawer" }, "Close");
  tdHead.appendChild(tdClose);
  const tdForm = el(doc, "form", { class: "cms-drawer-body", method: "dialog", id: "cms-templates-form" });
  const tdTypeSel = el(doc, "select", { id: "cms-tmpl-type-sel" });
  for (const ct of ["page", "post", "product", "book"]) {
    tdTypeSel.appendChild(el(doc, "option", { value: ct }, ct));
  }
  const tdTitleIn = el(doc, "input", { type: "text", id: "cms-tmpl-title", value: "{{title}} | {{site_name}}" });
  const tdDescIn = el(doc, "input", { type: "text", id: "cms-tmpl-desc", value: "{{excerpt}}" });
  const tdSchemaSel = el(doc, "select", { id: "cms-tmpl-schema" });
  for (const st of ["Article", "Product", "Book", "FAQPage", "None"]) {
    tdSchemaSel.appendChild(el(doc, "option", { value: st }, st));
  }
  const tdOriginIn = el(doc, "input", { type: "text", id: "cms-tmpl-origin", placeholder: "https://example.com (optional canonical origin)" });
  const tdRobotsArea = el(doc, "textarea", { id: "cms-tmpl-robots-txt", rows: "5" });
  const tdActions = el(doc, "section", { class: "cms-drawer-actions" });
  tdActions.appendChild(el(doc, "button", { type: "submit", class: "cms-btn-primary", id: "cms-save-templates-btn" }, "Save Templates & robots.txt"));
  tdForm.append(
    el(doc, "label", { for: "cms-tmpl-type-sel" }, "Content Type"),
    tdTypeSel,
    el(doc, "label", { for: "cms-tmpl-title" }, "Title Template Tokens"),
    tdTitleIn,
    el(doc, "label", { for: "cms-tmpl-desc" }, "Description Template Tokens"),
    tdDescIn,
    el(doc, "label", { for: "cms-tmpl-schema" }, "Default JSON-LD Schema"),
    tdSchemaSel,
    el(doc, "label", { for: "cms-tmpl-origin" }, "Canonical Site Origin"),
    tdOriginIn,
    el(doc, "label", { for: "cms-tmpl-robots-txt" }, "robots.txt Directives (Sitemap footer appended automatically)"),
    tdRobotsArea,
    tdActions
  );
  tmplDlg.append(tdHead, tdForm);
  shell.appendChild(tmplDlg);

  root.appendChild(shell);

  const wireDrawerClose = (dlg, closeBtn) => {
    closeBtn.addEventListener("click", () => closeDrawer(dlg));
    dlg.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeDrawer(dlg);
      }
    });
  };
  wireDrawerClose(localeDlg, ldClose);
  wireDrawerClose(tmplDlg, tdClose);

  const updateLiveSnippetLocal = () => {
    const entry = state.entries.find((e) => e.id === state.selectedEntryId);
    const titleTxt = (metaTitleIn.value || titleIn.value || (entry && entry.title) || "GrabLab Page").trim();
    const descTxt = (metaDescIn.value || (entry && entry.meta_description) || "Manage multi-language SEO and sitemaps.").trim();
    const slugTxt = (slugIn.value || (entry && entry.slug) || "page").trim();
    const locTxt = state.selectedLocaleCode || "en";
    const locObj = state.locales.find((l) => l.code === locTxt);
    const pref = locObj && !locObj.is_default ? locObj.url_prefix || locTxt : "";
    const origin = state.canonicalOrigin || "https://example.com";
    setSafeText(serpBreadcrumb, pref ? `${origin} › ${pref} › ${slugTxt}` : `${origin} › ${slugTxt}`);
    setSafeText(serpTitle, titleTxt);
    setSafeText(serpDesc, descTxt);

    const tPx = estimatePixelsLocal(titleTxt);
    const dPx = estimatePixelsLocal(descTxt);
    const maxTPx = state.serpMode === "mobile" ? 520 : 580;
    const maxDPx = state.serpMode === "mobile" ? 680 : 920;

    titleMeterProg.setAttribute("max", String(maxTPx));
    titleMeterProg.setAttribute("value", String(Math.min(tPx, maxTPx)));
    setSafeText(titleMeterOut, `Title: ${titleTxt.length} chars / ${tPx} px (${maxTPx} px max)`);

    descMeterProg.setAttribute("max", String(maxDPx));
    descMeterProg.setAttribute("value", String(Math.min(dPx, maxDPx)));
    setSafeText(descMeterOut, `Description: ${descTxt.length} chars / ${dPx} px (${maxDPx} px max)`);

    if (tPx > maxTPx || dPx > maxDPx) {
      const warns = [];
      if (tPx > maxTPx) warns.push(`Title may truncate (${tPx} > ${maxTPx} px)`);
      if (dPx > maxDPx) warns.push(`Description may truncate (${dPx} > ${maxDPx} px)`);
      serpWarn.removeAttribute("hidden");
      setSafeText(serpWarn, warns.join(" · "));
    } else {
      serpWarn.setAttribute("hidden", "");
      setSafeText(serpWarn, "");
    }
  };

  const setSerpMode = (mode) => {
    state.serpMode = mode === "mobile" ? "mobile" : "desktop";
    serpCard.setAttribute("data-serp-mode", state.serpMode);
    deskBtn.classList.toggle("is-active", state.serpMode === "desktop");
    mobBtn.classList.toggle("is-active", state.serpMode === "mobile");
    deskBtn.setAttribute("aria-pressed", state.serpMode === "desktop" ? "true" : "false");
    mobBtn.setAttribute("aria-pressed", state.serpMode === "mobile" ? "true" : "false");
    updateLiveSnippetLocal();
  };

  deskBtn.addEventListener("click", () => setSerpMode("desktop"));
  mobBtn.addEventListener("click", () => setSerpMode("mobile"));
  const handleModeKey = (e) => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      const next = state.serpMode === "desktop" ? "mobile" : "desktop";
      setSerpMode(next);
      (next === "desktop" ? deskBtn : mobBtn).focus();
    }
  };
  deskBtn.addEventListener("keydown", handleModeKey);
  mobBtn.addEventListener("keydown", handleModeKey);

  for (const inp of [slugIn, titleIn, metaTitleIn, metaDescIn]) {
    inp.addEventListener("input", updateLiveSnippetLocal);
  }

  const renderKPIs = () => {
    clearEl(kpiStrip);
    const activeLocs = state.locales.filter((l) => l.is_active).length;
    const needsUpdate = state.localizations.filter((l) => l.translation_status === "needs_update").length;
    const cards = [
      ["Active Locales", String(activeLocs)],
      ["Sitemap URLs", String(state.sitemapUrlCountStr || "0")],
      ["Sitemap Pages", String(state.sitemapPageCountStr || "1")],
      ["Needs Update", String(needsUpdate)],
    ];
    for (const [lbl, val] of cards) {
      const card = el(doc, "article", { class: "cms-kpi-bento-card" });
      card.appendChild(el(doc, "span", { class: "cms-kpi-label" }, lbl));
      card.appendChild(el(doc, "strong", { class: "cms-kpi-value cms-tabular-nums" }, val));
      kpiStrip.appendChild(card);
    }
  };

  const renderLocalesUI = () => {
    clearEl(localesListEl);
    clearEl(locSelect);
    const nonDefault = state.locales.filter((l) => !l.is_default);
    const targetPool = nonDefault.length > 0 ? nonDefault : state.locales;
    if (!targetPool.some((l) => l.code === state.selectedLocaleCode) && targetPool[0]) {
      state.selectedLocaleCode = targetPool[0].code;
    }

    for (const loc of state.locales) {
      const li = el(doc, "li", { class: "cms-form-item" });
      const row = el(doc, "section", { class: "cms-form-item-head" });
      const btn = el(doc, "button", { type: "button", class: "cms-form-select-btn" }, `${loc.label} (${loc.code})`);
      btn.addEventListener("click", () => {
        state.selectedLocaleCode = loc.code;
        locSelect.value = loc.code;
        loadEntryLocalizations();
      });
      const badges = el(doc, "span", { class: "cms-menu-item-meta" });
      if (loc.is_default) {
        badges.appendChild(el(doc, "span", { class: "cms-status-pill cms-status-pill--published" }, "Default"));
      } else {
        badges.appendChild(el(doc, "span", { class: "cms-status-pill" }, `/${loc.url_prefix || loc.code}`));
      }
      if (loc.is_rtl) {
        badges.appendChild(el(doc, "span", { class: "cms-status-pill cms-status-pill--scheduled" }, "RTL"));
      }
      row.append(btn, badges);
      li.appendChild(row);
      if (role === "admin" && !loc.is_default) {
        const delBtn = el(doc, "button", { type: "button", class: "cms-btn-secondary cms-btn-sm" }, "Delete");
        delBtn.addEventListener("click", async () => {
          try {
            await api.delete(`/api/admin/locales/${encodeURIComponent(loc.code)}`);
            showMsg(`Deleted locale ${loc.code}.`);
            await loadAll();
          } catch (err) {
            showMsg(err.message || "Failed to delete locale.", true);
          }
        });
        li.appendChild(delBtn);
      }
      localesListEl.appendChild(li);

      const opt = el(doc, "option", { value: loc.code }, `${loc.label} (${loc.code})${loc.is_default ? " [Default]" : ""}`);
      if (loc.code === state.selectedLocaleCode) {
        opt.setAttribute("selected", "");
      }
      locSelect.appendChild(opt);
    }
    locSelect.value = state.selectedLocaleCode;
    setSafeText(activeLocalePill, `Target: ${state.selectedLocaleCode || "en"}`);
  };

  const renderEntriesList = () => {
    clearEl(entriesListEl);
    for (const ent of state.entries) {
      const li = el(doc, "li", { class: ent.id === state.selectedEntryId ? "cms-form-item is-selected" : "cms-form-item" });
      const head = el(doc, "section", { class: "cms-form-item-head" });
      const btn = el(doc, "button", { type: "button", class: "cms-form-select-btn" }, ent.title);
      btn.addEventListener("click", () => {
        state.selectedEntryId = ent.id;
        renderEntriesList();
        loadEntryLocalizations();
      });
      head.append(btn, el(doc, "span", { class: statusPillClass(ent.status) }, ent.status));
      li.append(head, el(doc, "small", { class: "cms-mono cms-muted" }, ent.full_path));
      entriesListEl.appendChild(li);
    }
  };

  const bindTargetForm = () => {
    const entry = state.entries.find((e) => e.id === state.selectedEntryId);
    if (!entry) return;
    setSafeText(srcPathEl, entry.full_path);
    setSafeText(srcTitleEl, entry.title);
    setSafeText(srcMetaEl, `${entry.meta_title || entry.title} — ${entry.meta_description || ""}`);
    setSafeText(srcBodyEl, entry.body_html || "");
    setSafeText(activeLocalePill, `Target: ${state.selectedLocaleCode}`);

    const locRow = state.localizations.find((l) => l.locale_code === state.selectedLocaleCode);
    if (locRow) {
      slugIn.value = locRow.slug || entry.slug;
      titleIn.value = locRow.title || entry.title;
      metaTitleIn.value = locRow.meta_title || "";
      metaDescIn.value = locRow.meta_description || "";
      bodyIn.value = locRow.body_html || "";
      statusSel.value = locRow.translation_status || "draft";
      canonIn.value = locRow.canonical_url || "";
      robotsSel.value = locRow.robots_directive || "index,follow";
      ogMediaIn.value = locRow.og_image_media_id ? String(locRow.og_image_media_id) : "";
      schemaSel.value = locRow.schema_type || "Article";
      driftPill.className = statusPillClass(locRow.translation_status);
      setSafeText(driftPill, locRow.translation_status || "draft");
      try {
        const ov = JSON.parse(locRow.schema_override_json || "{}");
        const firstFaq = Array.isArray(ov.faq_items) ? ov.faq_items[0] : null;
        faqQIn.value = firstFaq ? firstFaq.question || "" : "";
        faqAIn.value = firstFaq ? firstFaq.answer || "" : "";
      } catch {
        faqQIn.value = "";
        faqAIn.value = "";
      }
    } else {
      slugIn.value = entry.slug || "";
      titleIn.value = entry.title || "";
      metaTitleIn.value = entry.meta_title || entry.title || "";
      metaDescIn.value = entry.meta_description || "";
      bodyIn.value = entry.body_html || "";
      statusSel.value = "draft";
      canonIn.value = "";
      robotsSel.value = "index,follow";
      ogMediaIn.value = "";
      schemaSel.value = "Article";
      faqQIn.value = "";
      faqAIn.value = "";
      driftPill.className = "cms-status-pill";
      setSafeText(driftPill, "untranslated");
    }
    updateLiveSnippetLocal();
  };

  const loadEntryLocalizations = async () => {
    if (!state.selectedEntryId) return;
    try {
      const res = await api.get(`/api/admin/entries/${state.selectedEntryId}/localizations`);
      state.localizations = Array.isArray(res.localizations) ? res.localizations : [];
      bindTargetForm();
      renderKPIs();
    } catch (err) {
      showMsg(err.message || "Failed to load entry localizations.", true);
    }
  };

  locSelect.addEventListener("change", () => {
    state.selectedLocaleCode = locSelect.value;
    bindTargetForm();
  });

  const runServerPreview = async () => {
    try {
      const schemaOverride =
        schemaSel.value === "FAQPage" && faqQIn.value.trim() && faqAIn.value.trim()
          ? { faq_items: [{ question: faqQIn.value.trim(), answer: faqAIn.value.trim() }] }
          : {};
      const tmpl = state.templates.find((t) => {
        const ent = state.entries.find((e) => e.id === state.selectedEntryId);
        return ent && t.content_type_slug === ent.content_type_slug;
      });
      const res = await api.post("/api/admin/seo/preview", {
        entry_id: state.selectedEntryId,
        title: titleIn.value,
        meta_title: metaTitleIn.value,
        meta_description: metaDescIn.value,
        excerpt: metaDescIn.value,
        slug: slugIn.value,
        locale_code: state.selectedLocaleCode,
        title_template: tmpl ? tmpl.title_template : "{{title}} | {{site_name}}",
        description_template: tmpl ? tmpl.description_template : "{{excerpt}}",
        schema_type: schemaSel.value,
        schema_override: schemaOverride,
      });
      const pv = res.preview || {};
      state.lastPreview = pv;
      setSafeText(serpBreadcrumb, pv.breadcrumb_url || "");
      setSafeText(serpTitle, pv.evaluated_title || titleIn.value);
      setSafeText(serpDesc, pv.evaluated_description || metaDescIn.value);
      setSafeText(jsonLdCode, pv.json_ld || "{}");
      if (Array.isArray(pv.warnings) && pv.warnings.length > 0) {
        serpWarn.removeAttribute("hidden");
        setSafeText(serpWarn, pv.warnings.join(" · "));
      } else {
        serpWarn.setAttribute("hidden", "");
      }
      showMsg("Server SEO preview & JSON-LD schema evaluated.");
    } catch (err) {
      showMsg(err.message || "Preview failed.", true);
    }
  };

  runPreviewBtn.addEventListener("click", runServerPreview);

  saveLocBtn.addEventListener("click", async () => {
    if (!state.selectedEntryId) return;
    try {
      const schemaOverride =
        schemaSel.value === "FAQPage" && faqQIn.value.trim() && faqAIn.value.trim()
          ? { faq_items: [{ question: faqQIn.value.trim(), answer: faqAIn.value.trim() }] }
          : {};
      const res = await api.put(
        `/api/admin/entries/${state.selectedEntryId}/localizations/${encodeURIComponent(state.selectedLocaleCode)}`,
        {
          slug: slugIn.value.trim(),
          title: titleIn.value.trim(),
          meta_title: metaTitleIn.value.trim(),
          meta_description: metaDescIn.value.trim(),
          body_html: bodyIn.value,
          canonical_url: canonIn.value.trim(),
          robots_directive: robotsSel.value,
          og_image_media_id: ogMediaIn.value.trim() ? Number.parseInt(ogMediaIn.value.trim(), 10) : null,
          schema_type: schemaSel.value,
          schema_override: schemaOverride,
          translation_status: statusSel.value,
        }
      );
      if (res.json_ld_preview) {
        setSafeText(jsonLdCode, res.json_ld_preview);
      }
      showMsg(`Saved ${state.selectedLocaleCode} translation.`);
      await loadEntryLocalizations();
    } catch (err) {
      showMsg(err.message || "Failed to save localization.", true);
    }
  });

  addLocaleBtn.addEventListener("click", () => {
    openDrawer(localeDlg, addLocaleBtn);
  });

  ldForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api.post("/api/admin/locales", {
        code: ldCodeIn.value.trim(),
        label: ldLabelIn.value.trim(),
        native_label: ldNativeIn.value.trim() || ldLabelIn.value.trim(),
        url_prefix: ldPrefixIn.value.trim(),
        is_rtl: ldRtlChk.checked,
        is_active: true,
      });
      closeDrawer(localeDlg);
      ldCodeIn.value = "";
      ldLabelIn.value = "";
      ldNativeIn.value = "";
      ldPrefixIn.value = "";
      ldRtlChk.checked = false;
      showMsg("Language added.");
      await loadAll();
    } catch (err) {
      showMsg(err.message || "Failed to add language.", true);
    }
  });

  const syncTemplateDrawerFields = () => {
    const t = state.templates.find((x) => x.content_type_slug === tdTypeSel.value);
    if (t) {
      tdTitleIn.value = t.title_template || "{{title}} | {{site_name}}";
      tdDescIn.value = t.description_template || "{{excerpt}}";
      tdSchemaSel.value = t.default_schema_type || "Article";
    }
    tdOriginIn.value = state.canonicalOrigin || "";
    tdRobotsArea.value = state.robotsTxt || "";
  };

  tdTypeSel.addEventListener("change", syncTemplateDrawerFields);
  tmplBtn.addEventListener("click", () => {
    syncTemplateDrawerFields();
    openDrawer(tmplDlg, tmplBtn);
  });

  tdForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api.put("/api/admin/seo/templates", {
        content_type_slug: tdTypeSel.value,
        title_template: tdTitleIn.value,
        description_template: tdDescIn.value,
        default_schema_type: tdSchemaSel.value,
        canonical_origin: tdOriginIn.value.trim(),
        robots_txt: tdRobotsArea.value,
      });
      closeDrawer(tmplDlg);
      showMsg("SEO template and robots.txt updated.");
      await loadAll();
    } catch (err) {
      showMsg(err.message || "Failed to update SEO templates.", true);
    }
  });

  const loadAll = async () => {
    try {
      const [locRes, tmplRes] = await Promise.all([api.get("/api/admin/locales"), api.get("/api/admin/seo/templates")]);
      state.locales = Array.isArray(locRes.locales) ? locRes.locales : [];
      state.templates = Array.isArray(tmplRes.templates) ? tmplRes.templates : [];
      state.entries = Array.isArray(tmplRes.entries) ? tmplRes.entries : [];
      state.robotsTxt = tmplRes.robots_txt || "";
      state.canonicalOrigin = tmplRes.canonical_origin || "";
      state.sitemapUrlCountStr = tmplRes.sitemap_url_count_str || "0";
      state.sitemapPageCountStr = tmplRes.sitemap_page_count_str || "1";
      if (!state.selectedEntryId && state.entries[0]) {
        state.selectedEntryId = state.entries[0].id;
      }
      renderLocalesUI();
      renderEntriesList();
      renderKPIs();
      await loadEntryLocalizations();
    } catch (err) {
      showMsg(err.message || "Failed to load SEO Studio.", true);
    }
  };

  loadAll();

  return {
    dispose() {},
  };
}
