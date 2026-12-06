// What this file does: Implements Milestone 5D's 3-Pane Wix Studio Nested Menu Builder (/admin/menus) with drag/keyboard reordering, conditional visibility rule editor, and live semantic <nav> preview (divCount === 0, innerHTMLWriteCount === 0, zero inline style="").
// What happens if deleted: GrabLab CMS Admin stops rendering the 3-Pane Visual Menu Builder on /admin/menus.

import { setSafeText } from "../grex/grex.js";
import { createCmsIcon } from "./icons.js";

export const MAX_MENU_DEPTH = 3; // 0-indexed: depths 0, 1, 2, 3 (4 levels)

export const VISIBILITY_SUBJECTS = Object.freeze([
  { value: "auth.is_authenticated", label: "Auth: Is Signed In" },
  { value: "user.role", label: "User: Role" },
  { value: "route.type", label: "Route: Type" },
  { value: "route.slug", label: "Route: Slug" },
  { value: "entry.status", label: "Entry: Status" },
  { value: "entry.author_id", label: "Entry: Author ID (int64)" },
  { value: "entry.tier_min", label: "Entry: Min Tier (int64)" },
  { value: "time.utc_ms", label: "Time: UTC Milliseconds (int64)" },
]);

export const VISIBILITY_OPS = Object.freeze([
  { value: "eq", label: "equals" },
  { value: "neq", label: "not equals" },
  { value: "in", label: "in list (comma-separated)" },
  { value: "not_in", label: "not in list" },
  { value: "gt", label: "> (int64)" },
  { value: "gte", label: ">= (int64)" },
  { value: "lt", label: "< (int64)" },
  { value: "lte", label: "<= (int64)" },
  { value: "contains", label: "contains" },
  { value: "exists", label: "exists" },
  { value: "not_exists", label: "not exists" },
]);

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

function slugify(raw) {
  return String(raw || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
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

function parseRuleset(raw) {
  if (raw && typeof raw === "object" && Array.isArray(raw.rules)) {
    return { mode: raw.mode === "any" ? "any" : "all", rules: raw.rules.map((r) => ({ ...r })) };
  }
  if (typeof raw === "string" && raw.trim() && raw.trim() !== "{}") {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.rules)) {
        return { mode: parsed.mode === "any" ? "any" : "all", rules: parsed.rules.map((r) => ({ ...r })) };
      }
    } catch {
      // ignore malformed JSON
    }
  }
  return { mode: "all", rules: [] };
}

export function flattenTree(nodes, depth = 0, out = [], keyCounter = { n: 1 }) {
  for (const node of nodes || []) {
    const ckey = node.client_id || String(node.id || `item_${keyCounter.n++}`);
    const linkType = node.link_type === "external" ? "custom" : String(node.link_type || "custom");
    out.push({
      client_id: ckey,
      label: String(node.label || "Untitled"),
      link_type: linkType,
      entry_id: node.entry_id ?? null,
      target_url: String(node.target_url || node.external_url || node.url || "/"),
      open_in_new_tab: Boolean(node.open_in_new_tab || node.target_blank),
      css_class: String(node.css_class || ""),
      visibility_rules: parseRuleset(node.visibility_rules || node.visibility_rules_json),
      depth: Math.min(MAX_MENU_DEPTH, Math.max(0, depth)),
    });
    if (Array.isArray(node.children) && node.children.length > 0) {
      flattenTree(node.children, depth + 1, out, keyCounter);
    }
  }
  return out;
}

export function buildNestedFromFlat(flatItems) {
  const out = [];
  const stack = [];
  for (let i = 0; i < flatItems.length; i += 1) {
    const it = flatItems[i];
    const d = Math.min(MAX_MENU_DEPTH, Math.max(0, Number(it.depth || 0)));
    while (stack.length > d) {
      stack.pop();
    }
    const parent = stack.length > 0 ? stack[stack.length - 1] : null;
    const node = {
      ...it,
      parent_key: parent ? parent.client_id : "",
      sort_order: i,
      children: [],
    };
    if (parent) {
      parent.children.push(node);
    } else {
      out.push(node);
    }
    stack.push(node);
  }
  return out;
}

function evalPreviewRule(rule, previewCtx) {
  const subj = String(rule.subject || "");
  const op = String(rule.op || "eq");
  const val = rule.value;
  if (subj === "auth.is_authenticated") {
    const want = val === true || val === "true" || val === "1" || val === 1;
    return op === "neq" ? previewCtx.auth !== want : previewCtx.auth === want;
  }
  if (subj === "user.role") {
    if (op === "eq") return previewCtx.role === String(val ?? "");
    if (op === "neq") return previewCtx.role !== String(val ?? "");
    if (op === "in" || op === "not_in") {
      const list = Array.isArray(val) ? val.map(String) : String(val ?? "").split(",").map((s) => s.trim()).filter(Boolean);
      const hit = list.includes(previewCtx.role);
      return op === "in" ? hit : !hit;
    }
  }
  return true;
}

function isPreviewVisible(item, previewCtx) {
  if (previewCtx.role === "all") return true;
  const rs = item.visibility_rules;
  if (!rs || !Array.isArray(rs.rules) || rs.rules.length === 0) return true;
  const mode = rs.mode === "any" ? "any" : "all";
  for (const r of rs.rules) {
    const ok = evalPreviewRule(r, previewCtx);
    if (mode === "all" && !ok) return false;
    if (mode === "any" && ok) return true;
  }
  return mode === "all";
}

/**
 * Mount the 3-Pane Wix Studio Nested Menu Builder (/admin/menus).
 */
export function mountMenuStudio(root, api, role = "admin", opts = {}) {
  const doc = opts.doc || globalThis.document;
  clearEl(root);

  if (role !== "admin" && role !== "editor") {
    root.appendChild(el(doc, "p", { class: "cms-alert cms-alert-error", role: "alert" }, "Navigation Menu Builder requires Admin or Editor access."));
    return { dispose() {} };
  }

  const state = {
    menus: [],
    sources: { pages: [], posts: [], taxonomies: [], forms: [] },
    selectedMenuId: "",
    flatItems: [],
    selectedItemIdx: 0,
    activeSourceTab: "pages",
    previewTheme: "dark",
    previewRole: "all",
    dragIndex: -1,
    seq: 100,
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

  // Top Polaris Action Bar
  const topBar = el(doc, "header", { class: "cms-bento-toolbar" });
  const topCopy = el(doc, "section", { class: "cms-bento-toolbar-copy" });
  topCopy.appendChild(el(doc, "h2", { class: "cms-section-title" }, "Visual Menu Studio"));
  topCopy.appendChild(el(doc, "p", { class: "cms-muted" }, "Build nested navigation trees (up to 4 levels), attach conditional visibility rules, and preview live semantic <nav> output."));
  topBar.appendChild(topCopy);

  const topActions = el(doc, "section", { class: "cms-menu-toolbar-actions" });
  const menuSelect = el(doc, "select", { id: "cms-menu-selector", "aria-label": "Select menu to edit", class: "cms-select-compact" });
  const slotSelect = el(doc, "select", { id: "cms-menu-slot-selector", "aria-label": "Assigned theme slot", class: "cms-select-compact" });
  for (const [val, lbl] of [["", "Unassigned slot"], ["primary", "Primary Header"], ["footer", "Footer"], ["mobile", "Mobile Drawer"], ["sidebar", "Sidebar"]]) {
    slotSelect.appendChild(el(doc, "option", { value: val }, lbl));
  }

  const newMenuBtn = el(doc, "button", { type: "button", class: "cms-btn-secondary cms-btn-with-icon", id: "cms-new-menu-btn" });
  newMenuBtn.appendChild(createCmsIcon("plus", { doc }));
  newMenuBtn.appendChild(el(doc, "span", {}, "New Menu"));

  const saveMenuBtn = el(doc, "button", { type: "button", class: "cms-btn-primary cms-btn-with-icon", id: "cms-save-menu-btn" });
  saveMenuBtn.appendChild(createCmsIcon("check", { doc }));
  saveMenuBtn.appendChild(el(doc, "span", {}, "Save Menu"));

  topActions.append(menuSelect, slotSelect, newMenuBtn, saveMenuBtn);
  topBar.appendChild(topActions);
  shell.appendChild(topBar);

  // 3-Pane Wix Studio Workbench
  const workbench = el(doc, "section", { class: "cms-studio-workbench", "aria-label": "Three-pane menu studio" });

  // Left Pane: Link Source Palette
  const palettePane = el(doc, "aside", { class: "cms-bento-card cms-studio-palette", "aria-label": "Menu link sources" });
  palettePane.appendChild(el(doc, "h3", { class: "cms-card-title" }, "Add Links"));
  const sourceTabs = el(doc, "nav", { class: "cms-filter-pills", "aria-label": "Link source categories" });
  const sourceList = el(doc, "ul", { class: "cms-palette-list", "aria-label": "Available link items" });
  const customFieldset = el(doc, "fieldset", { class: "cms-inspector-fieldset", hidden: "" });
  customFieldset.appendChild(el(doc, "legend", {}, "Custom URL"));
  const customLblInput = el(doc, "input", { type: "text", id: "cms-custom-link-label", placeholder: "Documentation" });
  const customUrlInput = el(doc, "input", { type: "text", id: "cms-custom-link-url", placeholder: "/docs or https://..." });
  const customAddBtn = el(doc, "button", { type: "button", class: "cms-btn-secondary cms-btn-sm", id: "cms-custom-link-add" }, "Add Custom Link");
  customFieldset.append(
    el(doc, "label", { for: "cms-custom-link-label" }, "Link Label"),
    customLblInput,
    el(doc, "label", { for: "cms-custom-link-url" }, "Target URL"),
    customUrlInput,
    customAddBtn
  );
  palettePane.append(sourceTabs, sourceList, customFieldset);

  // Center Pane: Interactive Nested Tree + Live <nav> Preview
  const canvasPane = el(doc, "section", { class: "cms-bento-card cms-studio-canvas", "aria-label": "Menu tree and live preview" });
  const canvasHead = el(doc, "header", { class: "cms-canvas-head" });
  canvasHead.appendChild(el(doc, "h3", { class: "cms-card-title" }, "Menu Hierarchy (Drag or Alt+Arrows)"));
  const previewControls = el(doc, "section", { class: "cms-menu-preview-controls" });
  const previewRoleSel = el(doc, "select", { id: "cms-menu-preview-role", "aria-label": "Preview visibility as role", class: "cms-select-compact" });
  for (const [rv, rl] of [["all", "Show All Items"], ["guest", "Preview: Guest"], ["viewer", "Preview: Viewer"], ["editor", "Preview: Editor"], ["admin", "Preview: Admin"]]) {
    previewRoleSel.appendChild(el(doc, "option", { value: rv }, rl));
  }
  const previewThemeBtn = el(doc, "button", { type: "button", class: "cms-btn-secondary cms-btn-sm", id: "cms-menu-preview-theme-btn" }, "Preview: Dark");
  previewControls.append(previewRoleSel, previewThemeBtn);
  canvasHead.appendChild(previewControls);

  const treeUl = el(doc, "ul", { class: "cms-menu-tree-list", id: "cms-menu-tree-list", "aria-label": "Nested menu items" });
  const livePreviewBox = el(doc, "section", { class: "cms-menu-live-preview", id: "cms-menu-live-preview", "data-preview-theme": "dark", "aria-label": "Live semantic nav preview" });
  canvasPane.append(canvasHead, treeUl, livePreviewBox);

  // Right Pane: Contextual Item Inspector + Conditional Visibility Rules
  const inspectorPane = el(doc, "aside", { class: "cms-bento-card cms-studio-inspector", "aria-label": "Menu item inspector" });
  inspectorPane.appendChild(el(doc, "h3", { class: "cms-card-title" }, "Item & Visibility Inspector"));
  const inspectorBody = el(doc, "section", { id: "cms-menu-inspector-body" });
  inspectorPane.appendChild(inspectorBody);

  workbench.append(palettePane, canvasPane, inspectorPane);
  shell.appendChild(workbench);

  // Slide-Over Dialog: Create New Menu
  const newMenuDlg = el(doc, "dialog", { class: "cms-drawer", id: "cms-new-menu-drawer", "aria-labelledby": "cms-new-menu-title" });
  const dlgHead = el(doc, "header", { class: "cms-drawer-head" });
  dlgHead.appendChild(el(doc, "h3", { id: "cms-new-menu-title" }, "Create Navigation Menu"));
  const dlgCloseBtn = el(doc, "button", { type: "button", class: "cms-btn-secondary cms-btn-sm cms-drawer-close", "aria-label": "Close new menu drawer" }, "Close");
  dlgHead.appendChild(dlgCloseBtn);
  const dlgForm = el(doc, "form", { class: "cms-drawer-body", method: "dialog" });
  const nmName = el(doc, "input", { type: "text", id: "cms-nm-name", required: "", placeholder: "Primary Header Menu" });
  const nmSlug = el(doc, "input", { type: "text", id: "cms-nm-slug", required: "", placeholder: "primary-header-menu" });
  const nmLoc = el(doc, "select", { id: "cms-nm-location" });
  for (const [val, lbl] of [["", "Unassigned"], ["primary", "Primary Header"], ["footer", "Footer"], ["mobile", "Mobile Drawer"], ["sidebar", "Sidebar"]]) {
    nmLoc.appendChild(el(doc, "option", { value: val }, lbl));
  }
  const nmDesc = el(doc, "input", { type: "text", id: "cms-nm-desc", placeholder: "Optional description" });
  const nmSubmit = el(doc, "button", { type: "submit", class: "cms-btn-primary", id: "cms-nm-submit" }, "Create Menu");
  dlgForm.append(
    el(doc, "label", { for: "cms-nm-name" }, "Menu Name"),
    nmName,
    el(doc, "label", { for: "cms-nm-slug" }, "Slug"),
    nmSlug,
    el(doc, "label", { for: "cms-nm-location" }, "Theme Location"),
    nmLoc,
    el(doc, "label", { for: "cms-nm-desc" }, "Description"),
    nmDesc,
    nmSubmit
  );
  newMenuDlg.append(dlgHead, dlgForm);
  shell.appendChild(newMenuDlg);
  root.appendChild(shell);

  nmName.addEventListener("input", () => {
    if (!nmSlug.dataset.touched) nmSlug.value = slugify(nmName.value);
  });
  nmSlug.addEventListener("input", () => {
    nmSlug.dataset.touched = "1";
  });
  dlgCloseBtn.addEventListener("click", () => closeDrawer(newMenuDlg));
  newMenuDlg.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      closeDrawer(newMenuDlg);
    }
  });
  newMenuBtn.addEventListener("click", () => openDrawer(newMenuDlg, newMenuBtn));

  const moveItemOrder = (idx, delta) => {
    const nextIdx = idx + delta;
    if (idx < 0 || idx >= state.flatItems.length || nextIdx < 0 || nextIdx >= state.flatItems.length) return;
    const copy = [...state.flatItems];
    const [picked] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, picked);
    if (nextIdx === 0) picked.depth = 0;
    else if (picked.depth > copy[nextIdx - 1].depth + 1) picked.depth = copy[nextIdx - 1].depth + 1;
    state.flatItems = copy;
    state.selectedItemIdx = nextIdx;
    renderAllCenterAndRight();
  };

  const changeItemDepth = (idx, delta) => {
    if (idx < 0 || idx >= state.flatItems.length) return;
    const cur = state.flatItems[idx];
    const maxAllowed = idx === 0 ? 0 : Math.min(MAX_MENU_DEPTH, state.flatItems[idx - 1].depth + 1);
    const nextD = Math.max(0, Math.min(maxAllowed, cur.depth + delta));
    if (nextD === cur.depth) {
      if (delta > 0 && cur.depth >= MAX_MENU_DEPTH) {
        showMsg("Maximum nesting depth of 4 levels (depth <= 3) reached.", true);
      }
      return;
    }
    cur.depth = nextD;
    renderAllCenterAndRight();
  };

  const addItemToMenu = (itemInput) => {
    state.seq += 1;
    state.flatItems.push({
      client_id: `new_${state.seq}`,
      label: itemInput.label,
      link_type: itemInput.link_type,
      entry_id: itemInput.entry_id ?? null,
      target_url: itemInput.target_url || "/",
      open_in_new_tab: Boolean(itemInput.open_in_new_tab),
      css_class: String(itemInput.css_class || ""),
      visibility_rules: { mode: "all", rules: [] },
      depth: 0,
    });
    state.selectedItemIdx = state.flatItems.length - 1;
    renderAllCenterAndRight();
  };

  const renderPalette = () => {
    clearEl(sourceTabs);
    const cats = [
      ["pages", "Pages"],
      ["posts", "Posts"],
      ["taxonomies", "Taxonomies"],
      ["forms", "Forms"],
      ["custom", "Custom URL"],
    ];
    for (const [k, lbl] of cats) {
      const b = el(doc, "button", { type: "button", class: state.activeSourceTab === k ? "cms-filter-pill is-active" : "cms-filter-pill" }, lbl);
      b.addEventListener("click", () => {
        state.activeSourceTab = k;
        renderPalette();
      });
      sourceTabs.appendChild(b);
    }

    clearEl(sourceList);
    if (state.activeSourceTab === "custom") {
      sourceList.setAttribute("hidden", "");
      customFieldset.removeAttribute("hidden");
      return;
    }
    customFieldset.setAttribute("hidden", "");
    sourceList.removeAttribute("hidden");

    const rows = state.sources[state.activeSourceTab] || [];
    if (rows.length === 0) {
      sourceList.appendChild(el(doc, "li", { class: "cms-muted" }, `No published ${state.activeSourceTab} available.`));
      return;
    }
    for (const src of rows) {
      const li = el(doc, "li", { class: "cms-palette-source-item" });
      const labelTxt = src.title || src.name || src.slug || "Untitled";
      const btn = el(doc, "button", { type: "button", class: "cms-palette-btn" });
      btn.appendChild(createCmsIcon("plus", { doc }));
      btn.appendChild(el(doc, "span", {}, labelTxt));
      btn.addEventListener("click", () => {
        if (state.activeSourceTab === "pages" || state.activeSourceTab === "posts") {
          addItemToMenu({ label: labelTxt, link_type: "entry", entry_id: src.entry_id, target_url: src.full_path });
        } else if (state.activeSourceTab === "taxonomies") {
          addItemToMenu({ label: labelTxt, link_type: "taxonomy", target_url: src.target_url });
        } else {
          addItemToMenu({ label: labelTxt, link_type: "form", target_url: src.target_url });
        }
      });
      li.appendChild(btn);
      sourceList.appendChild(li);
    }
  };

  customAddBtn.addEventListener("click", () => {
    const lbl = customLblInput.value.trim();
    const url = customUrlInput.value.trim();
    if (!lbl || !url) {
      showMsg("Custom link label and target URL are required.", true);
      return;
    }
    addItemToMenu({ label: lbl, link_type: "custom", target_url: url });
    customLblInput.value = "";
    customUrlInput.value = "";
  });

  const renderLivePreview = () => {
    clearEl(livePreviewBox);
    livePreviewBox.setAttribute("data-preview-theme", state.previewTheme);
    livePreviewBox.appendChild(el(doc, "h4", { class: "cms-sidebar-heading" }, "Live Semantic <nav> Output Preview"));

    const previewCtx = {
      auth: state.previewRole !== "guest" && state.previewRole !== "all",
      role: state.previewRole,
    };

    const nested = buildNestedFromFlat(state.flatItems);
    const buildPreviewList = (nodes) => {
      const visibleNodes = [];
      for (const n of nodes) {
        if (isPreviewVisible(n, previewCtx)) {
          visibleNodes.push(n);
        }
      }
      if (visibleNodes.length === 0) return null;
      const ul = el(doc, "ul", { class: "cms-preview-nav-list" });
      for (const n of visibleNodes) {
        const li = el(doc, "li", {});
        const aAttrs = { href: n.target_url || "#" };
        if (n.open_in_new_tab) {
          aAttrs.target = "_blank";
          aAttrs.rel = "noopener noreferrer";
        }
        li.appendChild(el(doc, "a", aAttrs, n.label));
        const subUl = buildPreviewList(n.children || []);
        if (subUl) li.appendChild(subUl);
        ul.appendChild(li);
      }
      return ul;
    };

    const nav = el(doc, "nav", { class: "cms-nav cms-nav-preview", "aria-label": "Live navigation preview" });
    const listEl = buildPreviewList(nested);
    if (listEl) {
      nav.appendChild(listEl);
    } else {
      nav.appendChild(el(doc, "p", { class: "cms-muted" }, "No visible items for this preview context."));
    }
    livePreviewBox.appendChild(nav);
  };

  const renderTree = () => {
    clearEl(treeUl);
    if (state.flatItems.length === 0) {
      treeUl.appendChild(el(doc, "li", { class: "cms-muted" }, "No menu items yet. Add links from the left palette."));
      return;
    }

    state.flatItems.forEach((item, idx) => {
      const isSelected = idx === state.selectedItemIdx;
      const li = el(doc, "li", {
        class: `cms-menu-tree-item cms-menu-depth-${item.depth}${isSelected ? " is-selected" : ""}`,
        draggable: "true",
        tabindex: "0",
        "data-item-idx": String(idx),
        "aria-label": `${item.label}, depth ${item.depth}`,
      });

      li.addEventListener("dragstart", () => {
        state.dragIndex = idx;
      });
      li.addEventListener("dragover", (e) => {
        if (typeof e.preventDefault === "function") e.preventDefault();
      });
      li.addEventListener("drop", (e) => {
        if (typeof e.preventDefault === "function") e.preventDefault();
        if (state.dragIndex >= 0 && state.dragIndex !== idx) {
          moveItemOrder(state.dragIndex, idx - state.dragIndex);
        }
        state.dragIndex = -1;
      });

      li.addEventListener("keydown", (e) => {
        if (e.altKey && e.key === "ArrowUp") {
          e.preventDefault();
          moveItemOrder(idx, -1);
        } else if (e.altKey && e.key === "ArrowDown") {
          e.preventDefault();
          moveItemOrder(idx, 1);
        } else if (e.altKey && e.key === "ArrowRight") {
          e.preventDefault();
          changeItemDepth(idx, 1);
        } else if (e.altKey && e.key === "ArrowLeft") {
          e.preventDefault();
          changeItemDepth(idx, -1);
        } else if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          state.selectedItemIdx = idx;
          renderAllCenterAndRight();
        }
      });

      const selectBtn = el(doc, "button", { type: "button", class: "cms-canvas-field-select" }, item.label);
      selectBtn.addEventListener("click", () => {
        state.selectedItemIdx = idx;
        renderAllCenterAndRight();
      });

      const metaWrap = el(doc, "section", { class: "cms-menu-item-meta" });
      metaWrap.appendChild(el(doc, "span", { class: "cms-status-pill" }, item.link_type));
      const ruleCount = item.visibility_rules?.rules?.length || 0;
      if (ruleCount > 0) {
        metaWrap.appendChild(el(doc, "span", { class: "cms-status-pill cms-status-pill--scheduled" }, `Rules: ${ruleCount}`));
      }

      const tools = el(doc, "section", { class: "cms-canvas-field-tools" });
      const upBtn = el(doc, "button", { type: "button", class: "cms-btn-secondary cms-btn-sm", "aria-label": `Move ${item.label} up` }, "↑");
      const dnBtn = el(doc, "button", { type: "button", class: "cms-btn-secondary cms-btn-sm", "aria-label": `Move ${item.label} down` }, "↓");
      const outBtn = el(doc, "button", { type: "button", class: "cms-btn-secondary cms-btn-sm", "aria-label": `Outdent ${item.label}` }, "←");
      const inBtn = el(doc, "button", { type: "button", class: "cms-btn-secondary cms-btn-sm", "aria-label": `Indent ${item.label}` }, "→");
      const delBtn = el(doc, "button", { type: "button", class: "cms-btn-secondary cms-btn-sm cms-danger-text", "aria-label": `Remove ${item.label}` }, "Remove");

      upBtn.addEventListener("click", () => moveItemOrder(idx, -1));
      dnBtn.addEventListener("click", () => moveItemOrder(idx, 1));
      outBtn.addEventListener("click", () => changeItemDepth(idx, -1));
      inBtn.addEventListener("click", () => changeItemDepth(idx, 1));
      delBtn.addEventListener("click", () => {
        state.flatItems.splice(idx, 1);
        state.selectedItemIdx = Math.max(0, Math.min(state.selectedItemIdx, state.flatItems.length - 1));
        renderAllCenterAndRight();
      });

      tools.append(upBtn, dnBtn, outBtn, inBtn, delBtn);
      li.append(selectBtn, metaWrap, tools);
      treeUl.appendChild(li);
    });
  };

  const renderInspector = () => {
    clearEl(inspectorBody);
    const item = state.flatItems[state.selectedItemIdx];
    if (!item) {
      inspectorBody.appendChild(el(doc, "p", { class: "cms-muted" }, "Select a menu item to edit its label, target, and visibility rules."));
      return;
    }

    const baseFs = el(doc, "fieldset", { class: "cms-inspector-fieldset" });
    baseFs.appendChild(el(doc, "legend", {}, "Link Properties"));
    const lblIn = el(doc, "input", { type: "text", id: "cms-insp-label", value: item.label });
    lblIn.addEventListener("input", () => {
      item.label = lblIn.value;
      renderTree();
      renderLivePreview();
    });

    const urlIn = el(doc, "input", { type: "text", id: "cms-insp-url", value: item.target_url });
    if (item.link_type === "entry") {
      urlIn.setAttribute("readonly", "");
    } else {
      urlIn.addEventListener("input", () => {
        item.target_url = urlIn.value;
        renderLivePreview();
      });
    }

    const cssIn = el(doc, "input", { type: "text", id: "cms-insp-css", value: item.css_class, placeholder: "optional-css-class" });
    cssIn.addEventListener("input", () => {
      item.css_class = cssIn.value;
    });

    const newTabLbl = el(doc, "label", { class: "cms-check-row" });
    const newTabChk = el(doc, "input", { type: "checkbox", id: "cms-insp-newtab" });
    newTabChk.checked = Boolean(item.open_in_new_tab);
    newTabChk.addEventListener("change", () => {
      item.open_in_new_tab = newTabChk.checked;
      renderLivePreview();
    });
    newTabLbl.append(newTabChk, el(doc, "span", {}, "Open in new tab"));

    baseFs.append(
      el(doc, "label", { for: "cms-insp-label" }, "Label"),
      lblIn,
      el(doc, "label", { for: "cms-insp-url" }, `Target URL (${item.link_type})`),
      urlIn,
      el(doc, "label", { for: "cms-insp-css" }, "CSS Class"),
      cssIn,
      newTabLbl
    );
    inspectorBody.appendChild(baseFs);

    // Conditional Visibility Rules Builder
    const visFs = el(doc, "fieldset", { class: "cms-inspector-fieldset", id: "cms-vis-fieldset" });
    visFs.appendChild(el(doc, "legend", {}, "Server-Evaluated Visibility Rules"));

    const modeSel = el(doc, "select", { id: "cms-vis-mode", "aria-label": "Visibility rule match mode" });
    modeSel.appendChild(el(doc, "option", { value: "all" }, "All rules must match (AND)"));
    modeSel.appendChild(el(doc, "option", { value: "any" }, "Any rule may match (OR)"));
    modeSel.value = item.visibility_rules.mode === "any" ? "any" : "all";
    modeSel.addEventListener("change", () => {
      item.visibility_rules.mode = modeSel.value;
      renderLivePreview();
    });
    visFs.appendChild(modeSel);

    const rulesList = el(doc, "ul", { class: "cms-vis-rules-list" });
    item.visibility_rules.rules.forEach((rule, rIdx) => {
      const rLi = el(doc, "li", { class: "cms-vis-rule-card" });
      const subjSel = el(doc, "select", { "aria-label": "Rule subject" });
      for (const s of VISIBILITY_SUBJECTS) {
        subjSel.appendChild(el(doc, "option", { value: s.value }, s.label));
      }
      subjSel.value = rule.subject || "auth.is_authenticated";
      subjSel.addEventListener("change", () => {
        rule.subject = subjSel.value;
        renderLivePreview();
      });

      const opSel = el(doc, "select", { "aria-label": "Rule operator" });
      for (const o of VISIBILITY_OPS) {
        opSel.appendChild(el(doc, "option", { value: o.value }, o.label));
      }
      opSel.value = rule.op || "eq";
      opSel.addEventListener("change", () => {
        rule.op = opSel.value;
        renderLivePreview();
      });

      const valIn = el(doc, "input", {
        type: "text",
        "aria-label": "Rule value",
        value: Array.isArray(rule.value) ? rule.value.join(", ") : String(rule.value ?? "true"),
      });
      valIn.addEventListener("input", () => {
        const raw = valIn.value.trim();
        if (rule.op === "in" || rule.op === "not_in") {
          rule.value = raw.split(",").map((s) => s.trim()).filter(Boolean);
        } else if (rule.subject === "auth.is_authenticated") {
          rule.value = raw === "true" || raw === "1";
        } else if (rule.op === "gt" || rule.op === "gte" || rule.op === "lt" || rule.op === "lte") {
          rule.value = /^-?\d+$/.test(raw) ? Number.parseInt(raw, 10) : raw;
        } else {
          rule.value = raw;
        }
        renderLivePreview();
      });

      const rmRuleBtn = el(doc, "button", { type: "button", class: "cms-btn-secondary cms-btn-sm cms-danger-text" }, "Remove Rule");
      rmRuleBtn.addEventListener("click", () => {
        item.visibility_rules.rules.splice(rIdx, 1);
        renderAllCenterAndRight();
      });

      rLi.append(subjSel, opSel, valIn, rmRuleBtn);
      rulesList.appendChild(rLi);
    });

    const addRuleBtn = el(doc, "button", { type: "button", class: "cms-btn-secondary cms-btn-sm", id: "cms-add-vis-rule-btn" }, "+ Add Visibility Rule");
    addRuleBtn.addEventListener("click", () => {
      item.visibility_rules.rules.push({ subject: "auth.is_authenticated", op: "eq", value: true });
      renderAllCenterAndRight();
    });

    visFs.append(rulesList, addRuleBtn);
    inspectorBody.appendChild(visFs);
  };

  const renderAllCenterAndRight = () => {
    renderTree();
    renderLivePreview();
    renderInspector();
  };

  const selectMenuById = (idStr) => {
    const found = state.menus.find((m) => String(m.id) === String(idStr));
    if (!found) return;
    state.selectedMenuId = String(found.id);
    menuSelect.value = state.selectedMenuId;
    slotSelect.value = found.location || "";
    state.flatItems = flattenTree(found.items || []);
    state.selectedItemIdx = 0;
    renderAllCenterAndRight();
  };

  menuSelect.addEventListener("change", () => selectMenuById(menuSelect.value));
  previewRoleSel.addEventListener("change", () => {
    state.previewRole = previewRoleSel.value;
    renderLivePreview();
  });
  previewThemeBtn.addEventListener("click", () => {
    state.previewTheme = state.previewTheme === "dark" ? "light" : "dark";
    setSafeText(previewThemeBtn, state.previewTheme === "dark" ? "Preview: Dark" : "Preview: Light");
    renderLivePreview();
  });

  slotSelect.addEventListener("change", async () => {
    if (!state.selectedMenuId) return;
    try {
      await api.put(`/api/admin/menus/${encodeURIComponent(state.selectedMenuId)}`, { location: slotSelect.value || null });
      showMsg(`Updated slot assignment to ${slotSelect.value || "unassigned"}.`);
      await loadMenus(state.selectedMenuId);
    } catch (err) {
      showMsg(err.message || "Failed to update menu slot.", true);
    }
  });

  saveMenuBtn.addEventListener("click", async () => {
    if (!state.selectedMenuId) {
      showMsg("Create or select a menu first.", true);
      return;
    }
    try {
      const nested = buildNestedFromFlat(state.flatItems);
      const flatPayload = [];
      const emitFlat = (nodes, parentKey = "") => {
        for (const n of nodes) {
          flatPayload.push({
            client_id: n.client_id,
            parent_key: parentKey,
            label: n.label,
            link_type: n.link_type,
            entry_id: n.entry_id,
            target_url: n.target_url,
            external_url: n.target_url,
            open_in_new_tab: n.open_in_new_tab,
            target_blank: n.open_in_new_tab,
            css_class: n.css_class,
            visibility_rules: n.visibility_rules,
            sort_order: flatPayload.length,
          });
          emitFlat(n.children || [], n.client_id);
        }
      };
      emitFlat(nested, "");
      await api.put(`/api/admin/menus/${encodeURIComponent(state.selectedMenuId)}/items`, { items: flatPayload });
      showMsg("Menu structure and conditional visibility rules saved.");
      await loadMenus(state.selectedMenuId);
    } catch (err) {
      showMsg(err.message || "Failed to save menu items.", true);
    }
  });

  dlgForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const created = await api.post("/api/admin/menus", {
        name: nmName.value.trim(),
        slug: nmSlug.value.trim(),
        location: nmLoc.value || null,
        description: nmDesc.value.trim(),
      });
      closeDrawer(newMenuDlg);
      nmName.value = "";
      nmSlug.value = "";
      delete nmSlug.dataset.touched;
      nmDesc.value = "";
      showMsg("Created navigation menu.");
      await loadMenus(created?.menu?.id ? String(created.menu.id) : "");
    } catch (err) {
      showMsg(err.message || "Failed to create menu.", true);
    }
  });

  async function loadMenus(preferredId = "") {
    try {
      const res = await api.get("/api/admin/menus");
      state.menus = res?.menus || [];
      if (res?.sources) state.sources = res.sources;

      clearEl(menuSelect);
      for (const m of state.menus) {
        menuSelect.appendChild(el(doc, "option", { value: String(m.id) }, `${m.name} (${m.location || "unassigned"})`));
      }
      renderPalette();

      if (state.menus.length > 0) {
        const pick = preferredId && state.menus.some((m) => String(m.id) === String(preferredId)) ? preferredId : String(state.menus[0].id);
        selectMenuById(pick);
      } else {
        renderAllCenterAndRight();
      }
    } catch (err) {
      showMsg(err.message || "Failed to load menus.", true);
    }
  }

  loadMenus(opts.initialMenuId || "");

  return {
    dispose() {},
  };
}
