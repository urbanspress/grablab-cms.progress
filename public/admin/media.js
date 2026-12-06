// What this file does: Implements Milestone 5C's Shopify Polaris + Wix Studio Smart Media & Digital Asset Vault (/admin/media), folder sidebar, Bento asset grid, interactive <figure>/<svg> focal-point crosshair picker, WCAG alt-text gate, WebP variant previewer, and 1-click expiring download link generator (divCount === 0, innerHTMLWriteCount === 0, zero inline style="").
// What happens if deleted: GrabLab CMS Admin stops rendering the Smart Media & Digital Asset Vault, focal-point crosshair picker, and download token manager.

import { setSafeText } from "../grex/grex.js";
import { createCmsIcon, SVG_NS } from "./icons.js";

export const VARIANT_LABELS = Object.freeze({
  thumb_320: "Thumbnail (320px WebP)",
  card_640: "Card (640px WebP)",
  content_1024: "Content (1024px WebP)",
  hero_1600: "Hero (1600px WebP)",
});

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

function formatMs(ms) {
  const n = Number(ms || 0);
  if (!Number.isFinite(n) || n <= 0) return "—";
  try {
    return new Date(n).toISOString().replace("T", " ").slice(0, 19) + "Z";
  } catch {
    return String(n);
  }
}

function formatBytes(n) {
  const v = Number(n || 0);
  if (!Number.isFinite(v) || v <= 0) return "0 B";
  if (v < 1024) return `${v} B`;
  if (v < 1048576) return `${(v / 1024).toFixed(1)} KB`;
  return `${(v / 1048576).toFixed(2)} MB`;
}

function clampBps(v) {
  const n = Number.parseInt(String(v ?? "5000"), 10);
  if (!Number.isFinite(n)) return 5000;
  if (n < 0) return 0;
  if (n > 10000) return 10000;
  return n;
}

function slugifyFolder(raw) {
  return String(raw || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

/**
 * Create an interactive semantic <figure> + <svg> focal-point crosshair picker (zero inline style="").
 */
export function createFocalCrosshairPicker(doc, initialX = 5000, initialY = 5000, onChange = null) {
  let fx = clampBps(initialX);
  let fy = clampBps(initialY);

  const figure = el(doc, "figure", {
    class: "cms-focal-stage",
    id: "cms-focal-stage",
    tabindex: "0",
    role: "application",
    "aria-label": "Interactive focal-point crosshair picker. Click or press Arrow keys to position focal point.",
  });

  const img = el(doc, "img", {
    class: "cms-focal-preview-img",
    alt: "Focal point preview",
  });
  figure.appendChild(img);

  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "cms-focal-overlay");
  svg.setAttribute("viewBox", "0 0 100 100");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("aria-hidden", "true");

  const lineH = doc.createElementNS(SVG_NS, "line");
  lineH.setAttribute("class", "cms-focal-axis");
  lineH.setAttribute("x1", "0");
  lineH.setAttribute("x2", "100");

  const lineV = doc.createElementNS(SVG_NS, "line");
  lineV.setAttribute("class", "cms-focal-axis");
  lineV.setAttribute("y1", "0");
  lineV.setAttribute("y2", "100");

  const ringOuter = doc.createElementNS(SVG_NS, "circle");
  ringOuter.setAttribute("class", "cms-focal-ring");
  ringOuter.setAttribute("r", "6");

  const ringDot = doc.createElementNS(SVG_NS, "circle");
  ringDot.setAttribute("class", "cms-focal-dot");
  ringDot.setAttribute("r", "1.8");

  svg.appendChild(lineH);
  svg.appendChild(lineV);
  svg.appendChild(ringOuter);
  svg.appendChild(ringDot);
  figure.appendChild(svg);

  const caption = el(doc, "figcaption", { class: "cms-focal-caption" });
  const readout = el(doc, "output", { class: "cms-tabular", id: "cms-focal-readout", for: "cms-focal-stage" });
  caption.appendChild(readout);
  figure.appendChild(caption);

  const syncVisual = () => {
    const px = (fx / 100).toFixed(2);
    const py = (fy / 100).toFixed(2);
    lineH.setAttribute("y1", py);
    lineH.setAttribute("y2", py);
    lineV.setAttribute("x1", px);
    lineV.setAttribute("x2", px);
    ringOuter.setAttribute("cx", px);
    ringOuter.setAttribute("cy", py);
    ringDot.setAttribute("cx", px);
    ringDot.setAttribute("cy", py);
    setSafeText(readout, `Focal Point: ${fx} bps × ${fy} bps (${(fx / 100).toFixed(0)}% × ${(fy / 100).toFixed(0)}%)`);
  };

  const setCoords = (nx, ny, notify = true) => {
    fx = clampBps(nx);
    fy = clampBps(ny);
    syncVisual();
    if (notify && typeof onChange === "function") {
      onChange(fx, fy);
    }
  };

  figure.addEventListener("click", (ev) => {
    if (typeof figure.getBoundingClientRect !== "function") return;
    const rect = figure.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;
    const relX = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
    const relY = Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height));
    setCoords(Math.round(relX * 10000), Math.round(relY * 10000), true);
  });

  figure.addEventListener("keydown", (ev) => {
    const step = ev.shiftKey ? 500 : 100;
    let handled = true;
    if (ev.key === "ArrowLeft") setCoords(fx - step, fy, true);
    else if (ev.key === "ArrowRight") setCoords(fx + step, fy, true);
    else if (ev.key === "ArrowUp") setCoords(fx, fy - step, true);
    else if (ev.key === "ArrowDown") setCoords(fx, fy + step, true);
    else if (ev.key === "Home") setCoords(5000, 5000, true);
    else handled = false;
    if (handled && typeof ev.preventDefault === "function") {
      ev.preventDefault();
    }
  });

  syncVisual();

  return {
    element: figure,
    img,
    svg,
    ringOuter,
    readout,
    setImage(src, alt) {
      if (src) {
        img.setAttribute("src", src);
        img.removeAttribute("hidden");
      } else {
        img.removeAttribute("src");
        img.setAttribute("hidden", "");
      }
      img.setAttribute("alt", alt || "Focal point preview");
    },
    setCoords,
    getCoords() {
      return { focal_x_bps: fx, focal_y_bps: fy };
    },
  };
}

/**
 * Mount the Milestone 5C Shopify Polaris + Wix Studio Smart Media & Digital Asset Vault (/admin/media).
 */
export function mountMediaVault(root, api, role = "admin", opts = {}) {
  const doc = opts.doc || globalThis.document;
  clearEl(root);

  if (role !== "admin" && role !== "editor" && role !== "author") {
    root.appendChild(el(doc, "p", { class: "cms-alert cms-alert-error", role: "alert" }, "Media Vault access requires Admin, Editor, or Author role."));
    return { dispose() {} };
  }

  const canManageFolders = role === "admin" || role === "editor";
  const canIssueTokens = role === "admin" || role === "editor";

  const state = {
    kpis: { total_assets: 0, total_variants: 0, wcag_missing_count: 0, active_tokens: 0, total_savings_bytes: 0 },
    folders: [],
    media: [],
    folderFilter: "",
    wcagMissingOnly: false,
    mimeFilter: "",
    searchText: "",
    activeAsset: null,
    activeTab: "focal",
    tokens: [],
    lastPlaintextUrl: "",
  };

  const shell = el(doc, "section", { class: "cms-polaris-shell", id: "cms-media-vault" });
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
  topCopy.appendChild(el(doc, "h2", { class: "cms-section-title" }, "Smart Media & Digital Asset Vault"));
  topCopy.appendChild(
    el(
      doc,
      "p",
      { class: "cms-muted" },
      "Organize assets in folders, position int64 focal-point crops, generate WebP variants, enforce WCAG alt text, and issue expiring download tokens."
    )
  );
  topBar.appendChild(topCopy);

  const topActions = el(doc, "section", { class: "cms-row" });
  let newFolderBtn = null;
  if (canManageFolders) {
    newFolderBtn = el(doc, "button", { type: "button", class: "cms-btn-secondary cms-btn-with-icon", id: "cms-media-new-folder-btn" });
    newFolderBtn.appendChild(createCmsIcon("folder", { doc }));
    newFolderBtn.appendChild(el(doc, "span", {}, "New Folder"));
    topActions.appendChild(newFolderBtn);
  }
  const uploadBtn = el(doc, "button", { type: "button", class: "cms-btn-primary cms-btn-with-icon", id: "cms-media-upload-btn" });
  uploadBtn.appendChild(createCmsIcon("upload", { doc }));
  uploadBtn.appendChild(el(doc, "span", {}, "Upload Asset"));
  topActions.appendChild(uploadBtn);
  topBar.appendChild(topActions);
  shell.appendChild(topBar);

  // KPI Strip
  const kpiGrid = el(doc, "section", { class: "cms-kpi-grid", "aria-label": "Media vault metrics" });
  shell.appendChild(kpiGrid);

  // 2-Column Vault Layout: Left Folder Sidebar + Center Bento Grid
  const vaultLayout = el(doc, "section", { class: "cms-vault-layout" });
  const sidebar = el(doc, "aside", { class: "cms-bento-card cms-vault-sidebar", "aria-label": "Media folders and smart filters" });
  const browserSection = el(doc, "section", { class: "cms-bento-card cms-vault-main", "aria-label": "Media asset grid" });
  vaultLayout.appendChild(sidebar);
  vaultLayout.appendChild(browserSection);
  shell.appendChild(vaultLayout);

  // Slide-Over Asset Inspector Drawer
  const drawer = el(doc, "dialog", {
    class: "cms-drawer cms-drawer--wide",
    id: "cms-media-inspector-drawer",
    "aria-labelledby": "cms-media-drawer-title",
  });
  const drawerHead = el(doc, "header", { class: "cms-drawer-head" });
  const drawerTitle = el(doc, "h3", { id: "cms-media-drawer-title" }, "Asset Inspector");
  const drawerCloseBtn = el(doc, "button", { type: "button", class: "cms-btn-secondary cms-drawer-close", "aria-label": "Close inspector" }, "Close");
  drawerHead.appendChild(drawerTitle);
  drawerHead.appendChild(drawerCloseBtn);
  drawer.appendChild(drawerHead);

  const drawerTabList = el(doc, "nav", { class: "cms-drawer-tabs", role: "tablist", "aria-label": "Asset inspector sections" });
  const tabFocal = el(doc, "button", { type: "button", class: "cms-drawer-tab", id: "media-tab-focal", role: "tab", "aria-selected": "true", "aria-controls": "media-panel-focal" }, "Focal Point & WCAG");
  const tabVariants = el(doc, "button", { type: "button", class: "cms-drawer-tab", id: "media-tab-variants", role: "tab", "aria-selected": "false", "aria-controls": "media-panel-variants" }, "WebP Variants");
  const tabTokens = el(doc, "button", { type: "button", class: "cms-drawer-tab", id: "media-tab-tokens", role: "tab", "aria-selected": "false", "aria-controls": "media-panel-tokens" }, "Download Vault");
  drawerTabList.appendChild(tabFocal);
  drawerTabList.appendChild(tabVariants);
  drawerTabList.appendChild(tabTokens);
  drawer.appendChild(drawerTabList);

  const drawerBody = el(doc, "section", { class: "cms-drawer-body" });
  drawer.appendChild(drawerBody);
  shell.appendChild(drawer);

  // Upload Asset <dialog>
  const uploadDlg = el(doc, "dialog", { class: "cms-drawer", id: "cms-media-upload-dialog", "aria-labelledby": "cms-upload-dlg-title" });
  const uploadHead = el(doc, "header", { class: "cms-drawer-head" });
  uploadHead.appendChild(el(doc, "h3", { id: "cms-upload-dlg-title" }, "Upload Media Asset"));
  const uploadCloseBtn = el(doc, "button", { type: "button", class: "cms-btn-secondary cms-drawer-close" }, "Close");
  uploadHead.appendChild(uploadCloseBtn);
  uploadDlg.appendChild(uploadHead);

  const uploadForm = el(doc, "form", { class: "cms-drawer-body", id: "cms-media-upload-form" });
  const upErr = el(doc, "p", { class: "cms-alert cms-alert-error", role: "alert", hidden: "" });
  const upFileLbl = el(doc, "label", { for: "cms-up-file", class: "cms-label-block" }, "Select File (PNG, JPEG, WebP, GIF, or PDF)");
  const upFileIn = el(doc, "input", { id: "cms-up-file", type: "file", accept: "image/png,image/jpeg,image/webp,image/gif,application/pdf", required: "required" });
  const upFolderLbl = el(doc, "label", { for: "cms-up-folder", class: "cms-label-block" }, "Target Folder (Optional)");
  const upFolderSel = el(doc, "select", { id: "cms-up-folder" });
  const upAltLbl = el(doc, "label", { for: "cms-up-alt", class: "cms-label-block" }, "Alternative Text (WCAG AA Required for Images)");
  const upAltIn = el(doc, "input", { id: "cms-up-alt", type: "text", placeholder: "Describe image meaning for screen readers" });
  const upDecLbl = el(doc, "label", { for: "cms-up-dec", class: "cms-row" });
  const upDecChk = el(doc, "input", { id: "cms-up-dec", type: "checkbox" });
  upDecLbl.appendChild(upDecChk);
  upDecLbl.appendChild(el(doc, "span", {}, "Purely decorative image (sets alt=\"\" and aria-hidden=\"true\")"));
  const upCapLbl = el(doc, "label", { for: "cms-up-cap", class: "cms-label-block" }, "Caption (Optional)");
  const upCapIn = el(doc, "input", { id: "cms-up-cap", type: "text" });
  const upActions = el(doc, "section", { class: "cms-drawer-actions" });
  const upSubmitBtn = el(doc, "button", { type: "submit", class: "cms-btn-primary" }, "Verify & Upload");
  upActions.appendChild(upSubmitBtn);
  uploadForm.append(upErr, upFileLbl, upFileIn, upFolderLbl, upFolderSel, upAltLbl, upAltIn, upDecLbl, upCapLbl, upCapIn, upActions);
  uploadDlg.appendChild(uploadForm);
  shell.appendChild(uploadDlg);

  // Create Folder <dialog>
  const folderDlg = el(doc, "dialog", { class: "cms-drawer", id: "cms-media-folder-dialog", "aria-labelledby": "cms-folder-dlg-title" });
  const folderHead = el(doc, "header", { class: "cms-drawer-head" });
  folderHead.appendChild(el(doc, "h3", { id: "cms-folder-dlg-title" }, "Create Media Folder"));
  const folderCloseBtn = el(doc, "button", { type: "button", class: "cms-btn-secondary cms-drawer-close" }, "Close");
  folderHead.appendChild(folderCloseBtn);
  folderDlg.appendChild(folderHead);

  const folderForm = el(doc, "form", { class: "cms-drawer-body", id: "cms-media-folder-form" });
  const fNameLbl = el(doc, "label", { for: "cms-fld-name", class: "cms-label-block" }, "Folder Name");
  const fNameIn = el(doc, "input", { id: "cms-fld-name", type: "text", required: "required", placeholder: "Book Covers" });
  const fSlugLbl = el(doc, "label", { for: "cms-fld-slug", class: "cms-label-block" }, "Folder Slug");
  const fSlugIn = el(doc, "input", { id: "cms-fld-slug", type: "text", required: "required", placeholder: "book-covers" });
  const fParentLbl = el(doc, "label", { for: "cms-fld-parent", class: "cms-label-block" }, "Parent Folder (Max Depth 5)");
  const fParentSel = el(doc, "select", { id: "cms-fld-parent" });
  const fActions = el(doc, "section", { class: "cms-drawer-actions" });
  fActions.appendChild(el(doc, "button", { type: "submit", class: "cms-btn-primary" }, "Create Folder"));
  folderForm.append(fNameLbl, fNameIn, fSlugLbl, fSlugIn, fParentLbl, fParentSel, fActions);
  folderDlg.appendChild(folderForm);
  shell.appendChild(folderDlg);

  root.appendChild(shell);

  fNameIn.addEventListener("input", () => {
    if (!fSlugIn.dataset.edited) {
      fSlugIn.value = slugifyFolder(fNameIn.value);
    }
  });
  fSlugIn.addEventListener("input", () => {
    fSlugIn.dataset.edited = "1";
  });

  const populateFolderSelect = (selectEl, includeRootLabel = "Root / Uncategorized") => {
    clearEl(selectEl);
    selectEl.appendChild(el(doc, "option", { value: "" }, includeRootLabel));
    for (const f of state.folders) {
      selectEl.appendChild(el(doc, "option", { value: f.id }, `${f.name} (${f.slug})`));
    }
  };

  const renderKpis = () => {
    clearEl(kpiGrid);
    const items = [
      { label: "Total Assets", value: state.kpis.total_assets_str || String(state.kpis.total_assets || 0), hint: "Uploaded originals" },
      { label: "WebP Variants", value: state.kpis.total_variants_str || String(state.kpis.total_variants || 0), hint: `Saved ${formatBytes(state.kpis.total_savings_bytes || 0)}` },
      { label: "Missing Alt Text", value: state.kpis.wcag_missing_count_str || String(state.kpis.wcag_missing_count || 0), hint: "WCAG AA compliance" },
      { label: "Active Links", value: state.kpis.active_tokens_str || String(state.kpis.active_tokens || 0), hint: "SHA-256 download vault" },
    ];
    for (const item of items) {
      const card = el(doc, "article", { class: "cms-kpi-card" });
      card.appendChild(el(doc, "p", { class: "cms-kpi-label" }, item.label));
      card.appendChild(el(doc, "p", { class: "cms-kpi-value cms-tabular" }, item.value));
      card.appendChild(el(doc, "p", { class: "cms-muted" }, item.hint));
      kpiGrid.appendChild(card);
    }
  };

  const renderSidebar = () => {
    clearEl(sidebar);
    sidebar.appendChild(el(doc, "h3", { class: "cms-sidebar-heading" }, "Smart Views"));
    const smartList = el(doc, "ul", { class: "cms-folder-list" });

    const mkFilterBtn = (id, label, active, onClick) => {
      const li = el(doc, "li", { class: "cms-folder-item" });
      const btn = el(doc, "button", {
        type: "button",
        id,
        class: active ? "cms-folder-btn is-active" : "cms-folder-btn",
      }, label);
      btn.addEventListener("click", onClick);
      li.appendChild(btn);
      return li;
    };

    smartList.appendChild(
      mkFilterBtn("cms-filter-all-assets", "All Assets", !state.folderFilter && !state.wcagMissingOnly, () => {
        state.folderFilter = "";
        state.wcagMissingOnly = false;
        loadVault();
      })
    );
    smartList.appendChild(
      mkFilterBtn("cms-filter-uncategorized", "Uncategorized", state.folderFilter === "uncategorized" && !state.wcagMissingOnly, () => {
        state.folderFilter = "uncategorized";
        state.wcagMissingOnly = false;
        loadVault();
      })
    );
    smartList.appendChild(
      mkFilterBtn(
        "cms-filter-wcag-missing",
        `Missing Alt Text (${state.kpis.wcag_missing_count || 0})`,
        state.wcagMissingOnly,
        () => {
          state.wcagMissingOnly = !state.wcagMissingOnly;
          loadVault();
        }
      )
    );
    sidebar.appendChild(smartList);

    sidebar.appendChild(el(doc, "h3", { class: "cms-sidebar-heading" }, "Folders"));
    const treeUl = el(doc, "ul", { class: "cms-folder-list", id: "cms-media-folder-tree" });
    if (state.folders.length === 0) {
      treeUl.appendChild(el(doc, "li", { class: "cms-muted" }, "No folders created yet."));
    } else {
      const byParent = new Map();
      for (const f of state.folders) {
        const key = f.parent_id || "";
        if (!byParent.has(key)) byParent.set(key, []);
        byParent.get(key).push(f);
      }
      const renderLevel = (parentId, targetUl, depth) => {
        const list = byParent.get(parentId) || [];
        for (const fld of list) {
          const li = el(doc, "li", { class: `cms-folder-item cms-folder-depth-${Math.min(5, depth)}` });
          const row = el(doc, "section", { class: "cms-folder-row" });
          const btn = el(doc, "button", {
            type: "button",
            class: state.folderFilter === fld.id ? "cms-folder-btn is-active" : "cms-folder-btn",
          });
          btn.appendChild(createCmsIcon("folder", { doc }));
          btn.appendChild(el(doc, "span", {}, fld.name));
          btn.addEventListener("click", () => {
            state.folderFilter = fld.id;
            state.wcagMissingOnly = false;
            loadVault();
          });
          row.appendChild(btn);
          if (canManageFolders) {
            const delF = el(doc, "button", {
              type: "button",
              class: "cms-btn-icon-only",
              "aria-label": `Delete folder ${fld.name}`,
            });
            delF.appendChild(createCmsIcon("trash", { doc }));
            delF.addEventListener("click", async () => {
              try {
                await api.delete(`/api/admin/media/folders/${encodeURIComponent(fld.id)}`);
                if (state.folderFilter === fld.id) state.folderFilter = "";
                showMsg(`Deleted folder "${fld.name}".`);
                await loadVault();
              } catch (err) {
                showMsg(err.message || "Failed to delete folder.", true);
              }
            });
            row.appendChild(delF);
          }
          li.appendChild(row);
          if (byParent.has(fld.id)) {
            const childUl = el(doc, "ul", { class: "cms-folder-list" });
            renderLevel(fld.id, childUl, depth + 1);
            li.appendChild(childUl);
          }
          targetUl.appendChild(li);
        }
      };
      renderLevel("", treeUl, 1);
    }
    sidebar.appendChild(treeUl);

    const filterGroup = el(doc, "fieldset", { class: "cms-inspector-fieldset" });
    filterGroup.appendChild(el(doc, "legend", {}, "Asset Filters"));
    const mimeSel = el(doc, "select", { id: "cms-vault-mime-filter", "aria-label": "Filter by file type" });
    for (const opt of [
      { value: "", label: "All Media Types" },
      { value: "image/", label: "Images (PNG/JPG/WebP/GIF)" },
      { value: "application/pdf", label: "PDF Documents" },
    ]) {
      const o = el(doc, "option", { value: opt.value }, opt.label);
      if (state.mimeFilter === opt.value) o.setAttribute("selected", "selected");
      mimeSel.appendChild(o);
    }
    mimeSel.value = state.mimeFilter;
    mimeSel.addEventListener("change", () => {
      state.mimeFilter = mimeSel.value;
      loadVault();
    });
    const searchIn = el(doc, "input", {
      id: "cms-vault-search",
      type: "search",
      placeholder: "Search filename or alt text",
      value: state.searchText,
      "aria-label": "Search media assets",
    });
    searchIn.addEventListener("change", () => {
      state.searchText = searchIn.value.trim();
      loadVault();
    });
    filterGroup.append(mimeSel, searchIn);
    sidebar.appendChild(filterGroup);
  };

  const renderBrowser = () => {
    clearEl(browserSection);
    const hdr = el(doc, "header", { class: "cms-canvas-head" });
    hdr.appendChild(el(doc, "h3", { class: "cms-card-title" }, `Assets (${state.media.length})`));
    browserSection.appendChild(hdr);

    const grid = el(doc, "ul", { class: "cms-media-bento-grid", id: "cms-media-bento-grid" });
    if (state.media.length === 0) {
      grid.appendChild(el(doc, "li", { class: "cms-muted" }, "No media assets match the current filter."));
      browserSection.appendChild(grid);
      return;
    }

    for (const asset of state.media) {
      const li = el(doc, "li", { class: "cms-media-bento-card" });
      const card = el(doc, "article", { class: "cms-media-card-inner" });

      const fig = el(doc, "figure", { class: "cms-media-thumb" });
      const isImg = String(asset.mime_type || "").startsWith("image/");
      if (isImg) {
        const thumbVar = (asset.variants || []).find((v) => v.variant_key === "thumb_320");
        const imgSrc = thumbVar ? thumbVar.url : asset.url;
        fig.appendChild(
          el(doc, "img", {
            src: imgSrc,
            alt: asset.alt_text || (asset.is_decorative ? "" : asset.original_name),
            loading: "lazy",
          })
        );
      } else {
        fig.appendChild(el(doc, "span", { class: "cms-media-doc-badge" }, "PDF Document"));
      }
      card.appendChild(fig);

      card.appendChild(el(doc, "h4", { class: "cms-media-card-title" }, asset.original_name));

      const dims = asset.width && asset.height ? `${asset.width}×${asset.height} px` : "Document";
      card.appendChild(
        el(doc, "p", { class: "cms-muted cms-tabular" }, `${dims} · ${formatBytes(asset.byte_size)}`)
      );

      const pillRow = el(doc, "section", { class: "cms-drawer-meta" });
      if (asset.wcag_status === "ok") {
        pillRow.appendChild(el(doc, "span", { class: "cms-status-pill cms-status-pill--published" }, "Alt OK"));
      } else if (asset.wcag_status === "decorative") {
        pillRow.appendChild(el(doc, "span", { class: "cms-status-pill cms-status-pill--draft" }, "Decorative"));
      } else {
        pillRow.appendChild(el(doc, "span", { class: "cms-status-pill cms-status-pill--in_review" }, "Alt Missing"));
      }
      if (isImg) {
        pillRow.appendChild(
          el(
            doc,
            "span",
            { class: "cms-status-pill cms-status-pill--scheduled cms-tabular" },
            `${asset.focal_x_bps ?? 5000}, ${asset.focal_y_bps ?? 5000} bps`
          )
        );
      }
      if (Number(asset.savings_bytes || 0) > 0) {
        pillRow.appendChild(
          el(doc, "span", { class: "cms-status-pill cms-status-pill--approved cms-tabular" }, `WebP -${formatBytes(asset.savings_bytes)}`)
        );
      }
      card.appendChild(pillRow);

      const actRow = el(doc, "section", { class: "cms-row" });
      const inspectBtn = el(doc, "button", { type: "button", class: "cms-btn-secondary cms-btn-with-icon" });
      inspectBtn.appendChild(createCmsIcon("crosshair", { doc }));
      inspectBtn.appendChild(el(doc, "span", {}, "Inspect & Vault"));
      inspectBtn.addEventListener("click", () => openInspector(asset, inspectBtn));
      actRow.appendChild(inspectBtn);

      const delBtn = el(doc, "button", { type: "button", class: "cms-btn-danger" }, "Delete");
      delBtn.addEventListener("click", async () => {
        try {
          await api.delete(`/api/admin/media/${asset.id}`);
          showMsg(`Deleted "${asset.original_name}".`);
          await loadVault();
        } catch (err) {
          showMsg(err.message || "Delete failed.", true);
        }
      });
      actRow.appendChild(delBtn);

      card.appendChild(actRow);
      li.appendChild(card);
      grid.appendChild(li);
    }
    browserSection.appendChild(grid);
  };

  const syncDrawerTabs = () => {
    const tabs = [
      { key: "focal", node: tabFocal },
      { key: "variants", node: tabVariants },
      { key: "tokens", node: tabTokens },
    ];
    for (const t of tabs) {
      t.node.setAttribute("aria-selected", state.activeTab === t.key ? "true" : "false");
    }
  };

  const renderDrawerBody = () => {
    clearEl(drawerBody);
    const asset = state.activeAsset;
    if (!asset) return;
    setSafeText(drawerTitle, asset.original_name || `Media #${asset.id}`);

    const metaStrip = el(doc, "section", { class: "cms-drawer-meta" });
    metaStrip.appendChild(el(doc, "span", { class: "cms-status-pill cms-status-pill--draft cms-tabular" }, `ID #${asset.id}`));
    metaStrip.appendChild(el(doc, "span", { class: "cms-status-pill cms-status-pill--scheduled" }, asset.storage_backend || "local"));
    metaStrip.appendChild(el(doc, "code", { class: "cms-mono" }, asset.url));
    drawerBody.appendChild(metaStrip);

    if (state.activeTab === "focal") {
      const panel = el(doc, "section", { id: "media-panel-focal", role: "tabpanel", "aria-labelledby": "media-tab-focal", class: "cms-drawer-body" });
      const fxIn = el(doc, "input", { id: "cms-meta-fx", type: "number", min: "0", max: "10000", step: "100", value: String(asset.focal_x_bps ?? 5000) });
      const fyIn = el(doc, "input", { id: "cms-meta-fy", type: "number", min: "0", max: "10000", step: "100", value: String(asset.focal_y_bps ?? 5000) });

      let picker = null;
      if (String(asset.mime_type || "").startsWith("image/")) {
        picker = createFocalCrosshairPicker(doc, asset.focal_x_bps ?? 5000, asset.focal_y_bps ?? 5000, (nx, ny) => {
          fxIn.value = String(nx);
          fyIn.value = String(ny);
        });
        picker.setImage(asset.url, asset.alt_text || asset.original_name);
        panel.appendChild(picker.element);

        fxIn.addEventListener("change", () => picker.setCoords(fxIn.value, fyIn.value, false));
        fyIn.addEventListener("change", () => picker.setCoords(fxIn.value, fyIn.value, false));
      }

      const form = el(doc, "form", { class: "cms-drawer-body", id: "cms-media-meta-form" });
      const metaErr = el(doc, "p", { class: "cms-alert cms-alert-error", role: "alert", hidden: "" });
      const fldSel = el(doc, "select", { id: "cms-meta-folder" });
      populateFolderSelect(fldSel, "Uncategorized");
      fldSel.value = asset.folder_id || "";

      const altIn = el(doc, "input", { id: "cms-meta-alt", type: "text", value: asset.alt_text || "", placeholder: "Required non-empty alt text unless decorative" });
      const decChk = el(doc, "input", { id: "cms-meta-dec", type: "checkbox" });
      if (asset.is_decorative) decChk.checked = true;
      const decLbl = el(doc, "label", { for: "cms-meta-dec", class: "cms-row" });
      decLbl.appendChild(decChk);
      decLbl.appendChild(el(doc, "span", {}, "Purely decorative image (aria-hidden)"));

      const capIn = el(doc, "input", { id: "cms-meta-cap", type: "text", value: asset.caption || "" });
      const backendSel = el(doc, "select", { id: "cms-meta-backend" });
      for (const b of ["local", "s3", "b2"]) {
        const o = el(doc, "option", { value: b }, b.toUpperCase());
        if ((asset.storage_backend || "local") === b) o.setAttribute("selected", "selected");
        backendSel.appendChild(o);
      }
      backendSel.value = asset.storage_backend || "local";
      const remoteKeyIn = el(doc, "input", { id: "cms-meta-remote-key", type: "text", value: asset.remote_object_key || "", placeholder: "ebooks/my-file.pdf (only for S3/B2)" });

      const coordGrid = el(doc, "section", { class: "cms-field-grid" });
      const fxWrap = el(doc, "p", { class: "cms-field" });
      fxWrap.appendChild(el(doc, "label", { for: "cms-meta-fx", class: "cms-label-block" }, "Focal X (0..10000 bps)"));
      fxWrap.appendChild(fxIn);
      const fyWrap = el(doc, "p", { class: "cms-field" });
      fyWrap.appendChild(el(doc, "label", { for: "cms-meta-fy", class: "cms-label-block" }, "Focal Y (0..10000 bps)"));
      fyWrap.appendChild(fyIn);
      coordGrid.append(fxWrap, fyWrap);

      form.append(
        metaErr,
        el(doc, "label", { for: "cms-meta-folder", class: "cms-label-block" }, "Folder"),
        fldSel,
        coordGrid,
        el(doc, "label", { for: "cms-meta-alt", class: "cms-label-block" }, "Alternative Text (WCAG AA)"),
        altIn,
        decLbl,
        el(doc, "label", { for: "cms-meta-cap", class: "cms-label-block" }, "Caption"),
        capIn,
        el(doc, "label", { for: "cms-meta-backend", class: "cms-label-block" }, "Storage Backend"),
        backendSel,
        el(doc, "label", { for: "cms-meta-remote-key", class: "cms-label-block" }, "Remote Object Key (S3 / B2)"),
        remoteKeyIn
      );

      const acts = el(doc, "section", { class: "cms-drawer-actions" });
      acts.appendChild(el(doc, "button", { type: "submit", class: "cms-btn-primary" }, "Save Asset & Regenerate WebP"));
      form.appendChild(acts);

      form.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        metaErr.setAttribute("hidden", "");
        try {
          const res = await api.patch(`/api/admin/media/${asset.id}/meta`, {
            folder_id: fldSel.value || null,
            focal_x_bps: Number.parseInt(fxIn.value || "5000", 10),
            focal_y_bps: Number.parseInt(fyIn.value || "5000", 10),
            alt_text: altIn.value.trim(),
            is_decorative: Boolean(decChk.checked),
            caption: capIn.value.trim(),
            storage_backend: backendSel.value,
            remote_object_key: remoteKeyIn.value.trim(),
          });
          state.activeAsset = res.media;
          showMsg("Updated asset metadata and regenerated responsive WebP variants.");
          await loadVault();
          renderDrawerBody();
        } catch (err) {
          metaErr.removeAttribute("hidden");
          setSafeText(metaErr, err.message || "Validation failed.");
        }
      });

      panel.appendChild(form);
      drawerBody.appendChild(panel);
      return;
    }

    if (state.activeTab === "variants") {
      const panel = el(doc, "section", { id: "media-panel-variants", role: "tabpanel", "aria-labelledby": "media-tab-variants", class: "cms-drawer-body" });
      const vars = asset.variants || [];
      if (vars.length === 0) {
        panel.appendChild(el(doc, "p", { class: "cms-muted" }, "No WebP variants generated for this asset (PDF or non-raster file)."));
      } else {
        const list = el(doc, "ul", { class: "cms-revision-list" });
        for (const v of vars) {
          const li = el(doc, "li", { class: "cms-revision-item" });
          const head = el(doc, "section", { class: "cms-revision-item-head" });
          head.appendChild(el(doc, "strong", {}, VARIANT_LABELS[v.variant_key] || v.variant_key));
          head.appendChild(el(doc, "span", { class: "cms-status-pill cms-status-pill--approved cms-tabular" }, `${v.width}×${v.height} px · ${formatBytes(v.byte_size)}`));
          li.appendChild(head);
          li.appendChild(el(doc, "p", { class: "cms-mono" }, `SHA-256: ${String(v.sha256_hex || "").slice(0, 16)}… · Focal (${v.focal_x_bps}, ${v.focal_y_bps}) bps`));
          li.appendChild(el(doc, "a", { href: v.url, target: "_blank", rel: "noopener noreferrer", class: "cms-link" }, v.url));
          list.appendChild(li);
        }
        panel.appendChild(list);
      }
      drawerBody.appendChild(panel);
      return;
    }

    // Download Vault tab
    const panel = el(doc, "section", { id: "media-panel-tokens", role: "tabpanel", "aria-labelledby": "media-tab-tokens", class: "cms-drawer-body" });
    if (!canIssueTokens) {
      panel.appendChild(el(doc, "p", { class: "cms-muted" }, "Issuing or revoking expiring download tokens requires Admin or Editor role."));
      drawerBody.appendChild(panel);
      return;
    }

    if (state.lastPlaintextUrl) {
      const revealBox = el(doc, "section", { class: "cms-bento-card" });
      revealBox.appendChild(el(doc, "p", { class: "cms-card-title" }, "One-Time Expiring Download URL (Copy Now)"));
      revealBox.appendChild(el(doc, "output", { class: "cms-mono", id: "cms-token-plaintext-url" }, state.lastPlaintextUrl));
      panel.appendChild(revealBox);
    }

    const tokForm = el(doc, "form", { class: "cms-inspector-fieldset", id: "cms-download-token-form" });
    tokForm.appendChild(el(doc, "legend", {}, "Generate Expiring Download Link"));
    const lblIn = el(doc, "input", { id: "cms-tok-label", type: "text", placeholder: "VIP Reader Bonus" });
    const maxIn = el(doc, "input", { id: "cms-tok-max", type: "number", min: "1", max: "100000", value: "5" });
    const hrsIn = el(doc, "input", { id: "cms-tok-hours", type: "number", min: "1", max: "8760", value: "72" });
    tokForm.append(
      el(doc, "label", { for: "cms-tok-label", class: "cms-label-block" }, "Label"),
      lblIn,
      el(doc, "label", { for: "cms-tok-max", class: "cms-label-block" }, "Max Downloads (1..100,000)"),
      maxIn,
      el(doc, "label", { for: "cms-tok-hours", class: "cms-label-block" }, "Expires In (Hours)"),
      hrsIn,
      el(doc, "button", { type: "submit", class: "cms-btn-primary", id: "cms-create-token-btn" }, "Generate Signed Link")
    );
    tokForm.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      try {
        const res = await api.post(`/api/admin/media/${asset.id}/download-tokens`, {
          label: lblIn.value.trim(),
          max_downloads: Number.parseInt(maxIn.value || "5", 10),
          expiry_hours: Number.parseInt(hrsIn.value || "72", 10),
        });
        state.lastPlaintextUrl = res.download_url || "";
        showMsg("Generated SHA-256 expiring download token.");
        await loadAssetTokens(asset.id);
        await loadVault();
        renderDrawerBody();
      } catch (err) {
        showMsg(err.message || "Failed to issue download token.", true);
      }
    });
    panel.appendChild(tokForm);

    const tokList = el(doc, "ul", { class: "cms-schedule-list" });
    if (state.tokens.length === 0) {
      tokList.appendChild(el(doc, "li", { class: "cms-muted" }, "No download links issued for this asset yet."));
    } else {
      const now = Date.now();
      for (const tok of state.tokens) {
        const li = el(doc, "li", { class: "cms-schedule-item" });
        const head = el(doc, "section", { class: "cms-schedule-item-head" });
        head.appendChild(el(doc, "strong", {}, tok.label || `Token ${tok.id}`));
        const expired = Number(tok.expires_at_ms || 0) <= now || Number(tok.remaining_downloads || 0) <= 0;
        const statusTxt = tok.is_revoked ? "revoked" : expired ? "expired" : "active";
        const pillCls = tok.is_revoked || expired ? "cms-status-pill cms-status-pill--failed" : "cms-status-pill cms-status-pill--published";
        head.appendChild(el(doc, "span", { class: pillCls }, statusTxt));
        li.appendChild(head);
        li.appendChild(
          el(
            doc,
            "p",
            { class: "cms-muted cms-tabular" },
            `Remaining: ${tok.remaining_downloads}/${tok.max_downloads} · Expires: ${formatMs(tok.expires_at_ms)}`
          )
        );
        if (!tok.is_revoked) {
          const revBtn = el(doc, "button", { type: "button", class: "cms-btn-danger" }, "Revoke Link");
          revBtn.addEventListener("click", async () => {
            try {
              await api.delete(`/api/admin/media/download-tokens/${encodeURIComponent(tok.id)}`);
              showMsg("Download token revoked immediately.");
              await loadAssetTokens(asset.id);
              await loadVault();
              renderDrawerBody();
            } catch (err) {
              showMsg(err.message || "Revoke failed.", true);
            }
          });
          li.appendChild(revBtn);
        }
        tokList.appendChild(li);
      }
    }
    panel.appendChild(tokList);
    drawerBody.appendChild(panel);
  };

  async function loadAssetTokens(mediaId) {
    if (!canIssueTokens) {
      state.tokens = [];
      return;
    }
    try {
      const res = await api.get(`/api/admin/media/${mediaId}/download-tokens`);
      state.tokens = res.tokens || [];
    } catch {
      state.tokens = [];
    }
  }

  async function openInspector(asset, triggerBtn) {
    state.activeAsset = asset;
    state.activeTab = "focal";
    state.lastPlaintextUrl = "";
    syncDrawerTabs();
    await loadAssetTokens(asset.id);
    renderDrawerBody();
    openDrawer(drawer, triggerBtn);
  }

  const switchTab = (key) => {
    state.activeTab = key;
    syncDrawerTabs();
    renderDrawerBody();
  };
  tabFocal.addEventListener("click", () => switchTab("focal"));
  tabVariants.addEventListener("click", () => switchTab("variants"));
  tabTokens.addEventListener("click", () => switchTab("tokens"));

  const handleTabKeydown = (ev) => {
    const order = [
      { key: "focal", node: tabFocal },
      { key: "variants", node: tabVariants },
      { key: "tokens", node: tabTokens },
    ];
    const idx = order.findIndex((t) => t.key === state.activeTab);
    let next = idx;
    if (ev.key === "ArrowRight") next = (idx + 1) % order.length;
    else if (ev.key === "ArrowLeft") next = (idx - 1 + order.length) % order.length;
    else if (ev.key === "Home") next = 0;
    else if (ev.key === "End") next = order.length - 1;
    else return;
    if (typeof ev.preventDefault === "function") ev.preventDefault();
    switchTab(order[next].key);
    if (typeof order[next].node.focus === "function") order[next].node.focus();
  };
  tabFocal.addEventListener("keydown", handleTabKeydown);
  tabVariants.addEventListener("keydown", handleTabKeydown);
  tabTokens.addEventListener("keydown", handleTabKeydown);

  const handleDrawerEsc = (dlg) => (ev) => {
    if (ev.key === "Escape") {
      if (typeof ev.preventDefault === "function") ev.preventDefault();
      closeDrawer(dlg);
    }
  };
  drawer.addEventListener("keydown", handleDrawerEsc(drawer));
  drawerCloseBtn.addEventListener("click", () => closeDrawer(drawer));
  uploadDlg.addEventListener("keydown", handleDrawerEsc(uploadDlg));
  uploadCloseBtn.addEventListener("click", () => closeDrawer(uploadDlg));
  folderDlg.addEventListener("keydown", handleDrawerEsc(folderDlg));
  folderCloseBtn.addEventListener("click", () => closeDrawer(folderDlg));

  uploadBtn.addEventListener("click", () => {
    populateFolderSelect(upFolderSel, "Uncategorized");
    if (state.folderFilter && state.folderFilter !== "uncategorized") {
      upFolderSel.value = state.folderFilter;
    }
    upErr.setAttribute("hidden", "");
    openDrawer(uploadDlg, uploadBtn);
  });

  if (newFolderBtn) {
    newFolderBtn.addEventListener("click", () => {
      populateFolderSelect(fParentSel, "Top-Level Folder");
      fNameIn.value = "";
      fSlugIn.value = "";
      delete fSlugIn.dataset.edited;
      openDrawer(folderDlg, newFolderBtn);
    });
  }

  folderForm.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    try {
      await api.post("/api/admin/media/folders", {
        name: fNameIn.value.trim(),
        slug: fSlugIn.value.trim(),
        parent_id: fParentSel.value || null,
      });
      closeDrawer(folderDlg);
      showMsg(`Created folder "${fNameIn.value.trim()}".`);
      await loadVault();
    } catch (err) {
      showMsg(err.message || "Failed to create folder.", true);
    }
  });

  uploadForm.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    upErr.setAttribute("hidden", "");
    const f = upFileIn.files && upFileIn.files[0];
    if (!f) {
      upErr.removeAttribute("hidden");
      setSafeText(upErr, "Please choose a PNG, JPEG, WebP, GIF, or PDF file.");
      return;
    }
    const isImg = String(f.type || "").startsWith("image/");
    const altVal = upAltIn.value.trim();
    const isDec = Boolean(upDecChk.checked);
    if (isImg && !altVal && !isDec) {
      upErr.removeAttribute("hidden");
      setSafeText(upErr, "WCAG AA requires non-empty Alt Text or checking Purely Decorative before uploading an image.");
      return;
    }
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("Failed to read selected file."));
        reader.readAsDataURL(f);
      });
      await api.post("/api/admin/media/upload", {
        original_name: f.name,
        mime_type: f.type || "application/octet-stream",
        data_base64: dataUrl,
        alt_text: altVal,
        is_decorative: isDec,
        caption: upCapIn.value.trim(),
        folder_id: upFolderSel.value || null,
      });
      upFileIn.value = "";
      upAltIn.value = "";
      upCapIn.value = "";
      upDecChk.checked = false;
      closeDrawer(uploadDlg);
      showMsg(`Uploaded "${f.name}" with responsive WebP variants.`);
      await loadVault();
    } catch (err) {
      upErr.removeAttribute("hidden");
      setSafeText(upErr, err.message || "Upload failed.");
    }
  });

  async function loadVault() {
    try {
      const params = [];
      if (state.folderFilter) params.push(`folder_id=${encodeURIComponent(state.folderFilter)}`);
      if (state.wcagMissingOnly) params.push("wcag_missing=1");
      if (state.mimeFilter) params.push(`mime_prefix=${encodeURIComponent(state.mimeFilter)}`);
      if (state.searchText) params.push(`q=${encodeURIComponent(state.searchText)}`);
      const qs = params.length > 0 ? `?${params.join("&")}` : "";

      const [fRes, mRes] = await Promise.all([
        api.get("/api/admin/media/folders").catch(() => ({ folders: [] })),
        api.get(`/api/admin/media${qs}`),
      ]);
      state.folders = fRes.folders || [];
      state.media = mRes.media || [];
      state.kpis = mRes.kpis || {
        total_assets: mRes.total || state.media.length,
        total_variants: 0,
        wcag_missing_count: 0,
        active_tokens: 0,
        total_savings_bytes: 0,
      };
      if (state.activeAsset) {
        const fresh = state.media.find((m) => m.id === state.activeAsset.id);
        if (fresh) state.activeAsset = fresh;
      }
      renderKpis();
      renderSidebar();
      renderBrowser();
    } catch (err) {
      showMsg(err.message || "Failed to load Media Vault.", true);
    }
  }

  loadVault();

  return {
    state,
    openInspector,
    dispose() {},
  };
}
