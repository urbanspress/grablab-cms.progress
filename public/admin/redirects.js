// What this file does: Implements Milestone 5D's Shopify Polaris Redirect Manager & 404 Hit Monitor (/admin/redirects) with 301/302 status pills, tabular-nums hit counters, and a 1-click <dialog> slide-over Create Redirect drawer (divCount === 0, innerHTMLWriteCount === 0, zero inline style="").
// What happens if deleted: GrabLab CMS Admin stops rendering /admin/redirects and 1-click 404-to-redirect resolution.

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

function formatMs(ms) {
  const n = Number(ms || 0);
  if (!Number.isFinite(n) || n <= 0) return "—";
  try {
    return new Date(n).toISOString().replace("T", " ").slice(0, 19) + "Z";
  } catch {
    return String(n);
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

/**
 * Mount the Shopify Polaris Redirect Manager & 404 Hit Monitor (/admin/redirects).
 */
export function mountRedirects(root, api, role = "admin", opts = {}) {
  const doc = opts.doc || globalThis.document;
  clearEl(root);

  if (role !== "admin" && role !== "editor") {
    root.appendChild(el(doc, "p", { class: "cms-alert cms-alert-error", role: "alert" }, "Redirect Manager requires Admin or Editor access."));
    return { dispose() {} };
  }

  const state = {
    activeTab: "redirects",
    nfFilter: "unresolved",
    kpis: {},
    redirects: [],
    slugHistory: [],
    notFoundLogs: [],
    resolveTargetLog: null,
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

  // Top Polaris Header + KPI Strip
  const topBar = el(doc, "header", { class: "cms-bento-toolbar" });
  const topCopy = el(doc, "section", { class: "cms-bento-toolbar-copy" });
  topCopy.appendChild(el(doc, "h2", { class: "cms-section-title" }, "Redirects & 404 Hit Monitor"));
  topCopy.appendChild(el(doc, "p", { class: "cms-muted" }, "Manage 301/302 URL redirects with DFS loop protection, inspect slug history, and resolve 404 traffic in one click."));
  topBar.appendChild(topCopy);
  shell.appendChild(topBar);

  const kpiStrip = el(doc, "section", { class: "cms-kpi-bento-grid", "aria-label": "Redirect and 404 metrics" });
  shell.appendChild(kpiStrip);

  // Tablist: Redirects | 404 Hit Monitor
  const tabList = el(doc, "nav", { class: "cms-drawer-tabs", role: "tablist", "aria-label": "Redirect manager views" });
  const tabRedirects = el(doc, "button", { type: "button", role: "tab", id: "tab-redirects", "aria-selected": "true", "aria-controls": "panel-redirects", class: "cms-drawer-tab" }, "Redirects");
  const tab404 = el(doc, "button", { type: "button", role: "tab", id: "tab-404-monitor", "aria-selected": "false", "aria-controls": "panel-404-monitor", class: "cms-drawer-tab" }, "404 Hit Monitor");
  tabList.append(tabRedirects, tab404);
  shell.appendChild(tabList);

  const panelRedirects = el(doc, "section", { role: "tabpanel", id: "panel-redirects", "aria-labelledby": "tab-redirects", class: "cms-bento-card" });
  const panel404 = el(doc, "section", { role: "tabpanel", id: "panel-404-monitor", "aria-labelledby": "tab-404-monitor", class: "cms-bento-card", hidden: "" });
  shell.append(panelRedirects, panel404);

  const switchTab = (tabKey) => {
    state.activeTab = tabKey;
    const isRedir = tabKey === "redirects";
    tabRedirects.setAttribute("aria-selected", isRedir ? "true" : "false");
    tab404.setAttribute("aria-selected", isRedir ? "false" : "true");
    if (isRedir) {
      panelRedirects.removeAttribute("hidden");
      panel404.setAttribute("hidden", "");
    } else {
      panel404.removeAttribute("hidden");
      panelRedirects.setAttribute("hidden", "");
    }
  };

  tabRedirects.addEventListener("click", () => switchTab("redirects"));
  tab404.addEventListener("click", () => switchTab("404"));
  const handleTabKey = (e) => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      const next = state.activeTab === "redirects" ? "404" : "redirects";
      switchTab(next);
      (next === "redirects" ? tabRedirects : tab404).focus();
    }
  };
  tabRedirects.addEventListener("keydown", handleTabKey);
  tab404.addEventListener("keydown", handleTabKey);

  // Panel 1: Create Redirect Form + Manual Table + Automatic Slug History Table
  const addForm = el(doc, "form", { class: "cms-redirect-add-form", id: "cms-add-redirect-form" });
  const addFs = el(doc, "fieldset", { class: "cms-inspector-fieldset" });
  addFs.appendChild(el(doc, "legend", {}, "Create 301 / 302 Redirect Rule"));
  const addRow = el(doc, "section", { class: "cms-redirect-form-grid" });
  const srcInput = el(doc, "input", { type: "text", id: "cms-redir-source", placeholder: "/old-promo", required: "", "aria-label": "Source Path" });
  const tgtInput = el(doc, "input", { type: "text", id: "cms-redir-target", placeholder: "/new-landing", required: "", "aria-label": "Target Path" });
  const codeSelect = el(doc, "select", { id: "cms-redir-code", "aria-label": "HTTP Status Code" });
  codeSelect.appendChild(el(doc, "option", { value: "301" }, "301 Permanent"));
  codeSelect.appendChild(el(doc, "option", { value: "302" }, "302 Temporary"));
  const notesInput = el(doc, "input", { type: "text", id: "cms-redir-notes", placeholder: "Campaign migration notes", "aria-label": "Notes" });
  const addBtn = el(doc, "button", { type: "submit", class: "cms-btn-primary cms-btn-with-icon", id: "cms-redir-create-btn" });
  addBtn.appendChild(createCmsIcon("plus", { doc }));
  addBtn.appendChild(el(doc, "span", {}, "Add Redirect"));
  addRow.append(srcInput, tgtInput, codeSelect, notesInput, addBtn);
  addFs.appendChild(addRow);
  addForm.appendChild(addFs);

  const manualTableWrap = el(doc, "section", { class: "cms-table-wrap" });
  const slugHistWrap = el(doc, "section", { class: "cms-table-wrap" });
  panelRedirects.append(addForm, manualTableWrap, slugHistWrap);

  // Panel 2: 404 Hit Monitor Filter Bar + Table
  const nfHead = el(doc, "header", { class: "cms-inbox-head" });
  nfHead.appendChild(el(doc, "h3", { class: "cms-card-title" }, "Logged 404 Paths"));
  const nfPills = el(doc, "nav", { class: "cms-filter-pills", "aria-label": "Filter 404 hits" });
  const nfPillBtns = new Map();
  for (const [fk, fl] of [["all", "All"], ["unresolved", "Unresolved"], ["resolved", "Resolved"]]) {
    const b = el(doc, "button", { type: "button", class: state.nfFilter === fk ? "cms-filter-pill is-active" : "cms-filter-pill" }, fl);
    b.addEventListener("click", () => {
      state.nfFilter = fk;
      for (const [k, btn] of nfPillBtns.entries()) btn.classList.toggle("is-active", k === fk);
      loadNotFoundLogs();
    });
    nfPillBtns.set(fk, b);
    nfPills.appendChild(b);
  }
  const nfTableWrap = el(doc, "section", { class: "cms-table-wrap" });
  panel404.append(nfHead, nfPills, nfTableWrap);

  // Slide-Over <dialog> Drawer: 1-Click Create Redirect from 404
  const resolveDlg = el(doc, "dialog", { class: "cms-drawer", id: "cms-redirect-resolve-drawer", "aria-labelledby": "cms-resolve-drawer-title" });
  const rHead = el(doc, "header", { class: "cms-drawer-head" });
  rHead.appendChild(el(doc, "h3", { id: "cms-resolve-drawer-title" }, "Create Redirect from 404 Hit"));
  const rCloseBtn = el(doc, "button", { type: "button", class: "cms-btn-secondary cms-btn-sm cms-drawer-close", "aria-label": "Close redirect drawer" }, "Close");
  rHead.appendChild(rCloseBtn);

  const rForm = el(doc, "form", { class: "cms-drawer-body", method: "dialog", id: "cms-resolve-404-form" });
  const rSourceReadout = el(doc, "input", { type: "text", id: "cms-resolve-source", readonly: "" });
  const rTargetInput = el(doc, "input", { type: "text", id: "cms-resolve-target", required: "", placeholder: "/new-destination" });
  const rCodeSel = el(doc, "select", { id: "cms-resolve-code" });
  rCodeSel.appendChild(el(doc, "option", { value: "301" }, "301 Permanent"));
  rCodeSel.appendChild(el(doc, "option", { value: "302" }, "302 Temporary"));
  const rNotesIn = el(doc, "input", { type: "text", id: "cms-resolve-notes", placeholder: "Resolved from 404 Hit Monitor" });
  const rActions = el(doc, "section", { class: "cms-drawer-actions" });
  const rSubmitBtn = el(doc, "button", { type: "submit", class: "cms-btn-primary", id: "cms-resolve-submit-btn" }, "Save Redirect Rule");
  rActions.appendChild(rSubmitBtn);
  rForm.append(
    el(doc, "label", { for: "cms-resolve-source" }, "404 Request Path"),
    rSourceReadout,
    el(doc, "label", { for: "cms-resolve-target" }, "Destination Target Path"),
    rTargetInput,
    el(doc, "label", { for: "cms-resolve-code" }, "Redirect Status"),
    rCodeSel,
    el(doc, "label", { for: "cms-resolve-notes" }, "Notes"),
    rNotesIn,
    rActions
  );
  resolveDlg.append(rHead, rForm);
  shell.appendChild(resolveDlg);
  root.appendChild(shell);

  rCloseBtn.addEventListener("click", () => closeDrawer(resolveDlg));
  resolveDlg.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      closeDrawer(resolveDlg);
    }
  });

  const renderKPIs = () => {
    clearEl(kpiStrip);
    const k = state.kpis || {};
    const cards = [
      ["Manual Rules", k.total_redirects_str ?? String(state.redirects.length)],
      ["Active Rules", k.active_redirects_str ?? "0"],
      ["Redirect Hits", k.total_hits_str ?? "0"],
      ["Unresolved 404s", k.unresolved_404_count_str ?? "0"],
      ["Auto Slug 301s", k.auto_slug_redirects_str ?? String(state.slugHistory.length)],
    ];
    for (const [label, val] of cards) {
      const card = el(doc, "article", { class: "cms-kpi-bento-card" });
      card.appendChild(el(doc, "span", { class: "cms-kpi-label" }, label));
      card.appendChild(el(doc, "strong", { class: "cms-kpi-value cms-tabular-nums" }, String(val)));
      kpiStrip.appendChild(card);
    }
  };

  const renderRedirectsTables = () => {
    clearEl(manualTableWrap);
    manualTableWrap.appendChild(el(doc, "h3", { class: "cms-card-title" }, "Manual Redirect Rules"));
    if (state.redirects.length === 0) {
      manualTableWrap.appendChild(el(doc, "p", { class: "cms-muted" }, "No manual redirect rules created yet."));
    } else {
      const tbl = el(doc, "table", { class: "cms-table" });
      const thead = el(doc, "thead", {});
      const hr = el(doc, "tr", {});
      for (const h of ["Source Path", "Target Path", "Code", "State", "Hits", "Last Hit", "Actions"]) {
        hr.appendChild(el(doc, "th", { scope: "col" }, h));
      }
      thead.appendChild(hr);
      const tbody = el(doc, "tbody", {});
      for (const r of state.redirects) {
        const tr = el(doc, "tr", {});
        tr.appendChild(el(doc, "td", { class: "cms-mono" }, r.source_path));
        tr.appendChild(el(doc, "td", { class: "cms-mono" }, r.target_path));
        const codeTd = el(doc, "td", {});
        codeTd.appendChild(el(doc, "span", { class: `cms-status-pill ${r.status_code === 301 ? "cms-status-pill--published" : "cms-status-pill--scheduled"}` }, String(r.status_code_str || r.status_code)));
        tr.appendChild(codeTd);

        const stTd = el(doc, "td", {});
        stTd.appendChild(el(doc, "span", { class: `cms-status-pill ${r.is_active ? "cms-status-pill--approved" : "cms-status-pill--draft"}` }, r.is_active ? "Active" : "Paused"));
        tr.appendChild(stTd);

        tr.appendChild(el(doc, "td", { class: "cms-tabular-nums" }, String(r.hit_count_str ?? r.hit_count ?? 0)));
        tr.appendChild(el(doc, "td", { class: "cms-tabular-nums" }, formatMs(r.last_hit_at_ms)));

        const actTd = el(doc, "td", { class: "cms-table-actions" });
        const toggleBtn = el(doc, "button", { type: "button", class: "cms-btn-secondary cms-btn-sm" }, r.is_active ? "Pause" : "Activate");
        toggleBtn.addEventListener("click", async () => {
          try {
            await api.patch(`/api/admin/redirects/${encodeURIComponent(r.id)}`, { is_active: !r.is_active });
            showMsg(`${r.is_active ? "Paused" : "Activated"} redirect ${r.source_path}.`);
            await loadAll();
          } catch (err) {
            showMsg(err.message || "Failed to update redirect.", true);
          }
        });
        const delBtn = el(doc, "button", { type: "button", class: "cms-btn-secondary cms-btn-sm cms-danger-text" }, "Delete");
        delBtn.addEventListener("click", async () => {
          try {
            await api.delete(`/api/admin/redirects/${encodeURIComponent(r.id)}`);
            showMsg(`Deleted redirect ${r.source_path}.`);
            await loadAll();
          } catch (err) {
            showMsg(err.message || "Failed to delete redirect.", true);
          }
        });
        actTd.append(toggleBtn, delBtn);
        tr.appendChild(actTd);
        tbody.appendChild(tr);
      }
      tbl.append(thead, tbody);
      manualTableWrap.appendChild(tbl);
    }

    clearEl(slugHistWrap);
    slugHistWrap.appendChild(el(doc, "h3", { class: "cms-card-title" }, "Automatic Slug Rename History (301)"));
    if (state.slugHistory.length === 0) {
      slugHistWrap.appendChild(el(doc, "p", { class: "cms-muted" }, "No automatic slug rename redirects recorded yet."));
    } else {
      const tbl = el(doc, "table", { class: "cms-table" });
      const thead = el(doc, "thead", {});
      const hr = el(doc, "tr", {});
      for (const h of ["Old Path", "Canonical Target", "Status", "Created"]) {
        hr.appendChild(el(doc, "th", { scope: "col" }, h));
      }
      thead.appendChild(hr);
      const tbody = el(doc, "tbody", {});
      for (const s of state.slugHistory) {
        const tr = el(doc, "tr", {});
        tr.appendChild(el(doc, "td", { class: "cms-mono" }, s.old_path));
        tr.appendChild(el(doc, "td", { class: "cms-mono" }, s.target_path));
        const stTd = el(doc, "td", {});
        stTd.appendChild(el(doc, "span", { class: "cms-status-pill cms-status-pill--published" }, "301 Auto"));
        tr.appendChild(stTd);
        tr.appendChild(el(doc, "td", { class: "cms-tabular-nums" }, String(s.created_at || "—")));
        tbody.appendChild(tr);
      }
      tbl.append(thead, tbody);
      slugHistWrap.appendChild(tbl);
    }
  };

  const renderNotFoundTable = () => {
    clearEl(nfTableWrap);
    if (state.notFoundLogs.length === 0) {
      nfTableWrap.appendChild(el(doc, "p", { class: "cms-muted" }, "No 404 paths logged for this filter."));
      return;
    }
    const tbl = el(doc, "table", { class: "cms-table" });
    const thead = el(doc, "thead", {});
    const hr = el(doc, "tr", {});
    for (const h of ["Request Path", "Hits", "Last Referrer", "Last Seen", "Status", "Action"]) {
      hr.appendChild(el(doc, "th", { scope: "col" }, h));
    }
    thead.appendChild(hr);
    const tbody = el(doc, "tbody", {});
    for (const nf of state.notFoundLogs) {
      const tr = el(doc, "tr", {});
      tr.appendChild(el(doc, "td", { class: "cms-mono" }, nf.request_path));
      tr.appendChild(el(doc, "td", { class: "cms-tabular-nums" }, String(nf.hit_count_str ?? nf.hit_count)));
      tr.appendChild(el(doc, "td", { class: "cms-mono" }, nf.last_referrer || "—"));
      tr.appendChild(el(doc, "td", { class: "cms-tabular-nums" }, formatMs(nf.last_seen_at_ms)));

      const isRes = Boolean(nf.resolved_redirect_id);
      const stTd = el(doc, "td", {});
      stTd.appendChild(el(doc, "span", { class: `cms-status-pill ${isRes ? "cms-status-pill--resolved" : "cms-status-pill--in_review"}` }, isRes ? "Resolved" : "Unresolved"));
      tr.appendChild(stTd);

      const actTd = el(doc, "td", {});
      if (!isRes) {
        const createBtn = el(doc, "button", { type: "button", class: "cms-btn-primary cms-btn-sm cms-create-redirect-404-btn" }, "Create Redirect");
        createBtn.addEventListener("click", () => {
          state.resolveTargetLog = nf;
          rSourceReadout.value = nf.request_path;
          rTargetInput.value = "";
          rCodeSel.value = "301";
          rNotesIn.value = "Resolved from 404 Hit Monitor";
          openDrawer(resolveDlg, createBtn);
        });
        actTd.appendChild(createBtn);
      } else {
        actTd.appendChild(el(doc, "span", { class: "cms-muted" }, String(nf.resolved_redirect_id)));
      }
      tr.appendChild(actTd);
      tbody.appendChild(tr);
    }
    tbl.append(thead, tbody);
    nfTableWrap.appendChild(tbl);
  };

  addForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api.post("/api/admin/redirects", {
        source_path: srcInput.value.trim(),
        target_path: tgtInput.value.trim(),
        status_code: Number.parseInt(codeSelect.value, 10),
        notes: notesInput.value.trim(),
      });
      srcInput.value = "";
      tgtInput.value = "";
      notesInput.value = "";
      showMsg("Created redirect rule.");
      await loadAll();
    } catch (err) {
      showMsg(err.message || "Failed to create redirect rule.", true);
    }
  });

  rForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.resolveTargetLog) return;
    try {
      await api.post(`/api/admin/not-found-logs/${encodeURIComponent(state.resolveTargetLog.id)}/resolve`, {
        target_path: rTargetInput.value.trim(),
        status_code: Number.parseInt(rCodeSel.value, 10),
        notes: rNotesIn.value.trim(),
      });
      closeDrawer(resolveDlg);
      showMsg(`Resolved ${state.resolveTargetLog.request_path} -> ${rTargetInput.value.trim()}.`);
      state.resolveTargetLog = null;
      await loadAll();
    } catch (err) {
      showMsg(err.message || "Failed to resolve 404 path.", true);
    }
  });

  async function loadRedirects() {
    const res = await api.get("/api/admin/redirects");
    state.kpis = res?.kpis || {};
    state.redirects = res?.redirects || [];
    state.slugHistory = res?.slug_history || [];
    renderKPIs();
    renderRedirectsTables();
  }

  async function loadNotFoundLogs() {
    const res = await api.get(`/api/admin/not-found-logs?filter=${encodeURIComponent(state.nfFilter)}&limit=100`);
    state.notFoundLogs = res?.not_found_logs || [];
    renderNotFoundTable();
  }

  async function loadAll() {
    try {
      await Promise.all([loadRedirects(), loadNotFoundLogs()]);
    } catch (err) {
      showMsg(err.message || "Failed to load redirect data.", true);
    }
  }

  loadAll();

  return {
    dispose() {},
  };
}
