// What this file does: Implements Milestone 5B's Shopify Polaris Editorial Queue (/admin/editorial), Slide-Over <dialog> Review Comment Thread & Schedule Drawer, and Semantic Side-by-Side Revision Diff Viewer (<ins>/<del>) with 1-click restore (divCount === 0, innerHTMLWriteCount === 0, zero inline style="").
// What happens if deleted: GrabLab CMS Admin stops rendering the Multi-Role Editorial Approval Queue, Scheduled Timeline, Review Threads, and Revision Diff Drawer.

import { setSafeText } from "../grex/grex.js";
import { createCmsIcon } from "./icons.js";

export const EDITORIAL_FILTERS = Object.freeze([
  { value: "", label: "All Entries" },
  { value: "in_review", label: "In Review" },
  { value: "approved", label: "Approved" },
  { value: "scheduled", label: "Scheduled" },
  { value: "draft", label: "Draft" },
  { value: "published", label: "Published" },
]);

export const REVIEW_ANCHORS = Object.freeze([
  { value: "general", label: "General" },
  { value: "title", label: "Title" },
  { value: "body", label: "Body" },
  { value: "seo_meta", label: "SEO Meta" },
  { value: "slug", label: "Slug" },
  { value: "custom_fields", label: "Custom Fields" },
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

function statusPill(doc, status, prefix = "") {
  const norm = String(status || "draft").toLowerCase();
  const label = prefix ? `${prefix}: ${norm.replace(/_/g, " ")}` : norm.replace(/_/g, " ");
  return el(doc, "span", { class: `cms-status-pill cms-status-pill--${norm}` }, label);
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
 * Mount the Shopify Polaris Editorial Queue, Scheduled Timeline & Slide-Over Review/Diff Drawer (/admin/editorial).
 */
export function mountEditorial(root, api, role = "admin", opts = {}) {
  const doc = opts.doc || globalThis.document;
  clearEl(root);

  if (role !== "admin" && role !== "editor" && role !== "author") {
    root.appendChild(el(doc, "p", { class: "cms-alert cms-alert-error", role: "alert" }, "Editorial workflow access requires Admin, Editor, or Author role."));
    return { dispose() {} };
  }

  const canApprove = role === "admin" || role === "editor";
  const state = {
    kpis: { in_review: 0, approved: 0, scheduled: 0, published: 0, draft: 0, changes_requested: 0 },
    entries: [],
    schedules: [],
    statusFilter: "",
    activeEntry: null,
    activeTab: "thread",
    reviews: [],
    revisions: [],
    diffReport: null,
    fromRev: "",
    toRev: "",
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
  const topLeft = el(doc, "section", { class: "cms-bento-toolbar-copy" });
  topLeft.appendChild(el(doc, "h2", { class: "cms-section-title" }, "Editorial Approval Queue"));
  topLeft.appendChild(
    el(
      doc,
      "p",
      { class: "cms-muted" },
      canApprove
        ? "Review author submissions, manage leased publish schedules, resolve inline feedback, and compare revision diffs."
        : "Submit drafts for editor approval, respond to inline feedback threads, and inspect revision diffs."
    )
  );
  topBar.appendChild(topLeft);

  if (canApprove) {
    const tickBtn = el(doc, "button", { type: "button", class: "cms-btn-primary cms-btn-with-icon", id: "cms-editorial-tick-btn" });
    tickBtn.appendChild(createCmsIcon("clock", { doc }));
    tickBtn.appendChild(el(doc, "span", {}, "Run Due Schedules"));
    tickBtn.addEventListener("click", async () => {
      try {
        const res = await api.post("/api/admin/editorial/scheduler/tick", {});
        showMsg(`Scheduler sweep completed (${res.completed || 0} job(s) executed).`, false);
        await loadQueue();
      } catch (err) {
        showMsg(err?.message || "Scheduler sweep failed.", true);
      }
    });
    topBar.appendChild(tickBtn);
  }
  shell.appendChild(topBar);

  // KPI Bento Strip
  const kpiStrip = el(doc, "section", { class: "cms-kpi-bento-grid", "aria-label": "Editorial pipeline metrics" });
  shell.appendChild(kpiStrip);

  // Split Workspace: Queue Cards + Upcoming Schedule Timeline
  const split = el(doc, "section", { class: "cms-polaris-split" });
  const timelineCard = el(doc, "aside", { class: "cms-bento-card", "aria-label": "Scheduled publishing timeline" });
  timelineCard.appendChild(el(doc, "h3", { class: "cms-card-title" }, "Scheduled Queue"));
  const timelineList = el(doc, "ul", { class: "cms-schedule-list" });
  timelineCard.appendChild(timelineList);
  split.appendChild(timelineCard);

  const queueCard = el(doc, "section", { class: "cms-bento-card", "aria-label": "Editorial entries queue" });
  const queueHead = el(doc, "header", { class: "cms-inbox-head" });
  queueHead.appendChild(el(doc, "h3", { class: "cms-card-title" }, "Submissions & Entries"));
  queueCard.appendChild(queueHead);

  const filterBar = el(doc, "nav", { class: "cms-filter-pills", "aria-label": "Filter queue by workflow status" });
  queueCard.appendChild(filterBar);

  const queueList = el(doc, "ul", { class: "cms-forms-card-list", "aria-label": "Editorial entries" });
  queueCard.appendChild(queueList);
  split.appendChild(queueCard);
  shell.appendChild(split);

  // Slide-Over Review & Revision Diff <dialog> Drawer
  const drawer = el(doc, "dialog", { class: "cms-drawer cms-drawer--wide", id: "cms-editorial-drawer", "aria-labelledby": "cms-editorial-drawer-title" });
  const drawerHead = el(doc, "header", { class: "cms-drawer-head" });
  const drawerTitle = el(doc, "h3", { id: "cms-editorial-drawer-title" }, "Editorial Review & Diffs");
  const drawerCloseBtn = el(doc, "button", { type: "button", class: "cms-btn-secondary cms-btn-sm cms-drawer-close", "aria-label": "Close editorial drawer" });
  drawerCloseBtn.appendChild(createCmsIcon("close", { doc }));
  drawerCloseBtn.addEventListener("click", () => closeDrawer(drawer));
  drawerHead.appendChild(drawerTitle);
  drawerHead.appendChild(drawerCloseBtn);
  drawer.appendChild(drawerHead);

  const tabList = el(doc, "nav", { class: "cms-drawer-tabs", role: "tablist", "aria-label": "Editorial drawer panels" });
  const tabThreadBtn = el(doc, "button", {
    type: "button",
    role: "tab",
    id: "ed-tab-thread",
    class: "cms-drawer-tab",
    "aria-selected": "true",
    "aria-controls": "ed-panel-thread",
  }, "Comments & Schedule");
  const tabDiffBtn = el(doc, "button", {
    type: "button",
    role: "tab",
    id: "ed-tab-diff",
    class: "cms-drawer-tab",
    "aria-selected": "false",
    "aria-controls": "ed-panel-diff",
  }, "Revisions & Side-by-Side Diff");
  tabList.appendChild(tabThreadBtn);
  tabList.appendChild(tabDiffBtn);
  drawer.appendChild(tabList);

  const panelThread = el(doc, "section", { id: "ed-panel-thread", role: "tabpanel", "aria-labelledby": "ed-tab-thread", class: "cms-drawer-body" });
  const panelDiff = el(doc, "section", { id: "ed-panel-diff", role: "tabpanel", "aria-labelledby": "ed-tab-diff", class: "cms-drawer-body", hidden: "" });
  drawer.appendChild(panelThread);
  drawer.appendChild(panelDiff);

  const setActiveTab = (tabName) => {
    state.activeTab = tabName;
    const isThread = tabName === "thread";
    tabThreadBtn.setAttribute("aria-selected", isThread ? "true" : "false");
    tabDiffBtn.setAttribute("aria-selected", isThread ? "false" : "true");
    if (isThread) {
      panelThread.removeAttribute("hidden");
      panelDiff.setAttribute("hidden", "");
    } else {
      panelDiff.removeAttribute("hidden");
      panelThread.setAttribute("hidden", "");
    }
  };

  tabThreadBtn.addEventListener("click", () => setActiveTab("thread"));
  tabDiffBtn.addEventListener("click", () => setActiveTab("diff"));
  const handleTabKeys = (ev) => {
    if (ev.key === "ArrowRight" || ev.key === "ArrowLeft" || ev.key === "Home" || ev.key === "End") {
      ev.preventDefault();
      const next = ev.key === "Home" ? "thread" : ev.key === "End" ? "diff" : state.activeTab === "thread" ? "diff" : "thread";
      setActiveTab(next);
      (next === "thread" ? tabThreadBtn : tabDiffBtn).focus();
    }
  };
  tabThreadBtn.addEventListener("keydown", handleTabKeys);
  tabDiffBtn.addEventListener("keydown", handleTabKeys);

  drawer.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") {
      ev.preventDefault();
      closeDrawer(drawer);
    }
  });
  shell.appendChild(drawer);
  root.appendChild(shell);

  function renderKPIs() {
    clearEl(kpiStrip);
    const k = state.kpis || {};
    const cards = [
      { label: "In Review", val: k.in_review_str || String(k.in_review || 0) },
      { label: "Approved", val: k.approved_str || String(k.approved || 0) },
      { label: "Scheduled", val: k.scheduled_str || String(k.scheduled || 0) },
      { label: "Published", val: k.published_str || String(k.published || 0) },
    ];
    for (const c of cards) {
      const card = el(doc, "article", { class: "cms-kpi-bento-card" });
      card.appendChild(el(doc, "span", { class: "cms-kpi-label" }, c.label));
      card.appendChild(el(doc, "strong", { class: "cms-kpi-value cms-tabular" }, c.val));
      kpiStrip.appendChild(card);
    }
  }

  function renderFilters() {
    clearEl(filterBar);
    for (const f of EDITORIAL_FILTERS) {
      const btn = el(doc, "button", {
        type: "button",
        class: state.statusFilter === f.value ? "cms-filter-pill is-active" : "cms-filter-pill",
      }, f.label);
      btn.addEventListener("click", () => {
        state.statusFilter = f.value;
        renderFilters();
        renderQueue();
      });
      filterBar.appendChild(btn);
    }
  }

  function renderTimeline() {
    clearEl(timelineList);
    if (!state.schedules.length) {
      timelineList.appendChild(el(doc, "li", { class: "cms-muted" }, "No scheduled publish or unpublish jobs yet."));
      return;
    }
    for (const sc of state.schedules) {
      const li = el(doc, "li", { class: "cms-schedule-item" });
      const head = el(doc, "header", { class: "cms-schedule-item-head" });
      head.appendChild(el(doc, "strong", {}, `Entry #${sc.entry_id_str || sc.entry_id} · ${sc.action}`));
      head.appendChild(statusPill(doc, sc.status));
      li.appendChild(head);
      li.appendChild(el(doc, "time", { class: "cms-muted cms-tabular" }, `Scheduled: ${formatMs(sc.scheduled_for_ms)}`));
      li.appendChild(el(doc, "small", { class: "cms-muted cms-tabular" }, `Fence #${sc.fence_token_str || sc.fence_token}${sc.lease_owner ? ` · ${sc.lease_owner}` : ""}`));
      if (canApprove && sc.status === "pending") {
        const cancelBtn = el(doc, "button", { type: "button", class: "cms-btn-secondary cms-btn-sm" }, "Cancel Schedule");
        cancelBtn.addEventListener("click", async () => {
          try {
            await api.delete(`/api/admin/entries/${sc.entry_id}/schedules/${sc.id}`);
            showMsg("Cancelled pending schedule.", false);
            await loadQueue();
          } catch (err) {
            showMsg(err?.message || "Failed to cancel schedule.", true);
          }
        });
        li.appendChild(cancelBtn);
      }
      timelineList.appendChild(li);
    }
  }

  async function runWorkflow(entry, action, extra = {}) {
    try {
      await api.post(`/api/admin/entries/${entry.id}/workflow`, { action, ...extra });
      showMsg(`Updated "${entry.title}" (${action.replace(/_/g, " ")}).`, false);
      await loadQueue();
      if (state.activeEntry && state.activeEntry.id === entry.id && drawer.open) {
        await openEntryDrawer(entry, null, false);
      }
    } catch (err) {
      showMsg(err?.message || "Workflow transition failed.", true);
    }
  }

  function renderQueue() {
    clearEl(queueList);
    const items = state.statusFilter
      ? state.entries.filter((e) => e.status === state.statusFilter)
      : state.entries;

    if (!items.length) {
      queueList.appendChild(el(doc, "li", { class: "cms-muted" }, "No entries match this workflow filter."));
      return;
    }

    for (const entry of items) {
      const li = el(doc, "li", { class: "cms-form-item" });
      const head = el(doc, "header", { class: "cms-form-item-head" });
      head.appendChild(el(doc, "strong", {}, entry.title || `Entry #${entry.id}`));
      head.appendChild(statusPill(doc, entry.status));
      li.appendChild(head);

      const meta = el(
        doc,
        "p",
        { class: "cms-muted cms-tabular" },
        `${entry.content_type_label || entry.content_type_slug} · ${entry.full_path} · Rev r${entry.latest_revision_num_str || entry.latest_revision_num || 0} · Open Notes: ${entry.open_comments_str || entry.open_comments || 0}`
      );
      li.appendChild(meta);

      const actions = el(doc, "section", { class: "cms-form-item-actions" });
      if (entry.status === "draft") {
        const subBtn = el(doc, "button", { type: "button", class: "cms-btn-primary cms-btn-sm cms-btn-with-icon" });
        subBtn.appendChild(createCmsIcon("send", { doc }));
        subBtn.appendChild(el(doc, "span", {}, "Submit for Review"));
        subBtn.addEventListener("click", () => runWorkflow(entry, "submit"));
        actions.appendChild(subBtn);
      }
      if (canApprove && entry.status === "in_review") {
        const appBtn = el(doc, "button", { type: "button", class: "cms-btn-primary cms-btn-sm cms-btn-with-icon" });
        appBtn.appendChild(createCmsIcon("check", { doc }));
        appBtn.appendChild(el(doc, "span", {}, "Approve"));
        appBtn.addEventListener("click", () => runWorkflow(entry, "approve"));
        actions.appendChild(appBtn);

        const chgBtn = el(doc, "button", { type: "button", class: "cms-btn-secondary cms-btn-sm" }, "Request Changes");
        chgBtn.addEventListener("click", () => runWorkflow(entry, "request_changes", { comment: "Changes requested via Editorial Queue" }));
        actions.appendChild(chgBtn);
      }
      if (canApprove && (entry.status === "approved" || entry.status === "scheduled")) {
        const pubBtn = el(doc, "button", { type: "button", class: "cms-btn-primary cms-btn-sm" }, "Publish Now");
        pubBtn.addEventListener("click", () => runWorkflow(entry, "publish"));
        actions.appendChild(pubBtn);
      }
      if (canApprove && entry.status === "published") {
        const unpubBtn = el(doc, "button", { type: "button", class: "cms-btn-secondary cms-btn-sm" }, "Unpublish");
        unpubBtn.addEventListener("click", () => runWorkflow(entry, "unpublish"));
        actions.appendChild(unpubBtn);
      }

      const inspectBtn = el(doc, "button", { type: "button", class: "cms-btn-secondary cms-btn-sm cms-btn-with-icon" });
      inspectBtn.appendChild(createCmsIcon("gitDiff", { doc }));
      inspectBtn.appendChild(el(doc, "span", {}, "Review & Diffs"));
      inspectBtn.addEventListener("click", () => openEntryDrawer(entry, inspectBtn, true));
      actions.appendChild(inspectBtn);

      li.appendChild(actions);
      queueList.appendChild(li);
    }
  }

  function renderThreadPanel() {
    clearEl(panelThread);
    const entry = state.activeEntry;
    if (!entry) return;

    const metaRow = el(doc, "section", { class: "cms-drawer-meta" });
    metaRow.appendChild(statusPill(doc, entry.status));
    metaRow.appendChild(el(doc, "span", { class: "cms-muted cms-mono" }, entry.full_path));
    panelThread.appendChild(metaRow);

    // Inline comment composer
    const commentFs = el(doc, "fieldset", { class: "cms-inspector-fieldset" });
    commentFs.appendChild(el(doc, "legend", {}, "Add Inline Editorial Note"));
    const anchorSel = el(doc, "select", { id: "ed-comment-anchor", "aria-label": "Field anchor" });
    for (const a of REVIEW_ANCHORS) {
      anchorSel.appendChild(el(doc, "option", { value: a.value }, a.label));
    }
    const commentTxt = el(doc, "textarea", { id: "ed-comment-text", rows: "3", placeholder: "Leave actionable editorial feedback..." });
    const postBtn = el(doc, "button", { type: "button", class: "cms-btn-primary cms-btn-sm cms-btn-with-icon" });
    postBtn.appendChild(createCmsIcon("comment", { doc }));
    postBtn.appendChild(el(doc, "span", {}, "Post Comment"));
    postBtn.addEventListener("click", async () => {
      const txt = String(commentTxt.value || "").trim();
      if (!txt) {
        showMsg("Please enter a comment before posting.", true);
        return;
      }
      try {
        await api.post(`/api/admin/entries/${entry.id}/reviews`, {
          field_anchor: anchorSel.value || "general",
          comment_text: txt,
        });
        commentTxt.value = "";
        await refreshEntryDetails(entry.id);
        renderThreadPanel();
        await loadQueue();
      } catch (err) {
        showMsg(err?.message || "Failed to post comment.", true);
      }
    });
    commentFs.appendChild(el(doc, "label", { for: "ed-comment-anchor", class: "cms-form-label" }, "Section Anchor"));
    commentFs.appendChild(anchorSel);
    commentFs.appendChild(el(doc, "label", { for: "ed-comment-text", class: "cms-form-label" }, "Comment"));
    commentFs.appendChild(commentTxt);
    commentFs.appendChild(postBtn);
    panelThread.appendChild(commentFs);

    // Schedule box (Editor / Admin only)
    if (canApprove) {
      const schedFs = el(doc, "fieldset", { class: "cms-inspector-fieldset" });
      schedFs.appendChild(el(doc, "legend", {}, "Schedule Publish / Unpublish"));
      const actSel = el(doc, "select", { id: "ed-sched-action", "aria-label": "Schedule action" });
      actSel.appendChild(el(doc, "option", { value: "publish" }, "Publish (Requires Approved)"));
      actSel.appendChild(el(doc, "option", { value: "unpublish" }, "Unpublish (Requires Published)"));

      const defaultIso = new Date(Date.now() + 3600 * 1000).toISOString().slice(0, 16);
      const dtInput = el(doc, "input", { type: "datetime-local", id: "ed-sched-dt", value: defaultIso });
      const schedBtn = el(doc, "button", { type: "button", class: "cms-btn-secondary cms-btn-sm cms-btn-with-icon" });
      schedBtn.appendChild(createCmsIcon("calendar", { doc }));
      schedBtn.appendChild(el(doc, "span", {}, "Save Schedule"));
      schedBtn.addEventListener("click", async () => {
        const parsedMs = Date.parse(String(dtInput.value || ""));
        if (!Number.isFinite(parsedMs) || parsedMs <= 0) {
          showMsg("Enter a valid UTC date/time for scheduling.", true);
          return;
        }
        try {
          const res = await api.post(`/api/admin/entries/${entry.id}/schedules`, {
            action: actSel.value || "publish",
            scheduled_for_ms: String(Math.trunc(parsedMs)),
          });
          if (res && res.entry) {
            state.activeEntry = { ...state.activeEntry, ...res.entry };
          }
          showMsg("Schedule saved.", false);
          await refreshEntryDetails(entry.id);
          renderThreadPanel();
          await loadQueue();
        } catch (err) {
          showMsg(err?.message || "Failed to save schedule.", true);
        }
      });
      schedFs.appendChild(el(doc, "label", { for: "ed-sched-action", class: "cms-form-label" }, "Action"));
      schedFs.appendChild(actSel);
      schedFs.appendChild(el(doc, "label", { for: "ed-sched-dt", class: "cms-form-label" }, "Target UTC Time"));
      schedFs.appendChild(dtInput);
      schedFs.appendChild(schedBtn);
      panelThread.appendChild(schedFs);
    }

    // Comment thread list
    panelThread.appendChild(el(doc, "h4", { class: "cms-card-title" }, "Review Activity & Comments"));
    const ul = el(doc, "ul", { class: "cms-editorial-thread" });
    if (!state.reviews.length) {
      ul.appendChild(el(doc, "li", { class: "cms-muted" }, "No comments or transitions recorded yet."));
    } else {
      for (const rv of state.reviews) {
        const li = el(doc, "li", { class: "cms-editorial-comment" });
        const head = el(doc, "header", { class: "cms-editorial-comment-head" });
        head.appendChild(el(doc, "strong", {}, `${rv.decision.replace(/_/g, " ")} · ${rv.field_anchor}`));
        head.appendChild(statusPill(doc, rv.is_resolved ? "resolved" : "in_review", rv.is_resolved ? "Resolved" : "Open"));
        li.appendChild(head);
        li.appendChild(el(doc, "p", {}, rv.comment_text));
        li.appendChild(el(doc, "time", { class: "cms-muted cms-tabular" }, `${rv.from_status} -> ${rv.to_status} · ${formatMs(rv.created_at_ms)}`));
        if (canApprove) {
          const toggleBtn = el(
            doc,
            "button",
            { type: "button", class: "cms-btn-secondary cms-btn-sm" },
            rv.is_resolved ? "Reopen Thread" : "Resolve Thread"
          );
          toggleBtn.addEventListener("click", async () => {
            try {
              await api.patch(`/api/admin/entries/${entry.id}/reviews/${rv.id}`, { is_resolved: !rv.is_resolved });
              await refreshEntryDetails(entry.id);
              renderThreadPanel();
              await loadQueue();
            } catch (err) {
              showMsg(err?.message || "Failed to update thread.", true);
            }
          });
          li.appendChild(toggleBtn);
        }
        ul.appendChild(li);
      }
    }
    panelThread.appendChild(ul);
  }

  function renderDiffSideBySide(report) {
    const wrap = el(doc, "section", { class: "cms-drawer-body" });
    const sumRow = el(doc, "section", { class: "cms-diff-summary cms-tabular" });
    sumRow.appendChild(statusPill(doc, "published", `+${report.added_lines_str || report.added_lines || 0} Added`));
    sumRow.appendChild(statusPill(doc, "failed", `-${report.deleted_lines_str || report.deleted_lines || 0} Removed`));
    sumRow.appendChild(statusPill(doc, "draft", `${report.unchanged_lines_str || report.unchanged_lines || 0} Unchanged`));
    wrap.appendChild(sumRow);

    for (const fld of report.fields || []) {
      const fCard = el(doc, "section", { class: "cms-diff-field-card" });
      fCard.appendChild(el(doc, "strong", {}, `${fld.label}${fld.changed ? " (Modified)" : " (Unchanged)"}`));
      const grid = el(doc, "section", { class: "cms-diff-grid" });

      const leftPane = el(doc, "article", { class: "cms-diff-pane", "aria-label": `${fld.label} original revision` });
      leftPane.appendChild(el(doc, "h5", { class: "cms-diff-pane-title cms-tabular" }, `Revision #${report.from_revision_str || report.from_revision}`));
      const leftList = el(doc, "ol", { class: "cms-diff-lines" });

      const rightPane = el(doc, "article", { class: "cms-diff-pane", "aria-label": `${fld.label} target revision` });
      rightPane.appendChild(el(doc, "h5", { class: "cms-diff-pane-title cms-tabular" }, `Revision #${report.to_revision_str || report.to_revision}`));
      const rightList = el(doc, "ol", { class: "cms-diff-lines" });

      for (const hk of fld.hunks || []) {
        if (hk.op === "eq") {
          const lLi = el(doc, "li", { class: "cms-diff-line" });
          lLi.appendChild(el(doc, "span", { class: "cms-diff-lnum cms-tabular" }, hk.line_a_str || String(hk.line_a)));
          lLi.appendChild(el(doc, "code", {}, hk.text || ""));
          leftList.appendChild(lLi);

          const rLi = el(doc, "li", { class: "cms-diff-line" });
          rLi.appendChild(el(doc, "span", { class: "cms-diff-lnum cms-tabular" }, hk.line_b_str || String(hk.line_b)));
          rLi.appendChild(el(doc, "code", {}, hk.text || ""));
          rightList.appendChild(rLi);
        } else if (hk.op === "del") {
          const lLi = el(doc, "li", { class: "cms-diff-line" });
          lLi.appendChild(el(doc, "span", { class: "cms-diff-lnum cms-tabular" }, hk.line_a_str || String(hk.line_a)));
          lLi.appendChild(el(doc, "del", { class: "cms-diff-del" }, hk.text || ""));
          leftList.appendChild(lLi);
        } else if (hk.op === "add") {
          const rLi = el(doc, "li", { class: "cms-diff-line" });
          rLi.appendChild(el(doc, "span", { class: "cms-diff-lnum cms-tabular" }, hk.line_b_str || String(hk.line_b)));
          rLi.appendChild(el(doc, "ins", { class: "cms-diff-add" }, hk.text || ""));
          rightList.appendChild(rLi);
        }
      }

      leftPane.appendChild(leftList);
      rightPane.appendChild(rightList);
      grid.appendChild(leftPane);
      grid.appendChild(rightPane);
      fCard.appendChild(grid);
      wrap.appendChild(fCard);
    }
    return wrap;
  }

  function renderDiffPanel() {
    clearEl(panelDiff);
    const entry = state.activeEntry;
    if (!entry) return;

    if (!state.revisions.length) {
      panelDiff.appendChild(el(doc, "p", { class: "cms-muted" }, "No immutable revisions recorded for this entry yet."));
      return;
    }

    const controls = el(doc, "section", { class: "cms-diff-controls" });
    const fromSel = el(doc, "select", { id: "ed-diff-from", "aria-label": "From revision" });
    const toSel = el(doc, "select", { id: "ed-diff-to", "aria-label": "To revision" });
    for (const r of state.revisions) {
      const rStr = r.revision_num_str || String(r.revision_num);
      const optA = el(doc, "option", { value: rStr }, `r${rStr} — ${r.title}`);
      if (rStr === String(state.fromRev)) optA.setAttribute("selected", "");
      fromSel.appendChild(optA);

      const optB = el(doc, "option", { value: rStr }, `r${rStr} — ${r.title}`);
      if (rStr === String(state.toRev)) optB.setAttribute("selected", "");
      toSel.appendChild(optB);
    }

    const cmpBtn = el(doc, "button", { type: "button", class: "cms-btn-primary cms-btn-sm" }, "Compare Revisions");
    cmpBtn.addEventListener("click", async () => {
      state.fromRev = fromSel.value;
      state.toRev = toSel.value;
      try {
        state.diffReport = await api.get(`/api/admin/entries/${entry.id}/revisions/diff?from=${encodeURIComponent(state.fromRev)}&to=${encodeURIComponent(state.toRev)}`);
        renderDiffPanel();
      } catch (err) {
        showMsg(err?.message || "Failed to load diff.", true);
      }
    });
    controls.appendChild(fromSel);
    controls.appendChild(toSel);
    controls.appendChild(cmpBtn);
    panelDiff.appendChild(controls);

    if (state.diffReport) {
      panelDiff.appendChild(renderDiffSideBySide(state.diffReport));
    }

    panelDiff.appendChild(el(doc, "h4", { class: "cms-card-title" }, "Immutable Revision History"));
    const revList = el(doc, "ul", { class: "cms-revision-list" });
    for (const r of state.revisions) {
      const li = el(doc, "li", { class: "cms-revision-item" });
      const head = el(doc, "header", { class: "cms-revision-item-head" });
      head.appendChild(el(doc, "strong", { class: "cms-tabular" }, `Revision #${r.revision_num_str || r.revision_num} · ${r.title}`));
      head.appendChild(statusPill(doc, r.status));
      li.appendChild(head);
      li.appendChild(el(doc, "p", { class: "cms-muted cms-mono cms-tabular" }, `${r.change_summary || "Snapshot"} · sha256:${String(r.content_sha256 || "").slice(0, 12)} · ${formatMs(r.created_at_ms)}`));
      if (canApprove) {
        const restBtn = el(doc, "button", { type: "button", class: "cms-btn-secondary cms-btn-sm cms-btn-with-icon" });
        restBtn.appendChild(createCmsIcon("restore", { doc }));
        restBtn.appendChild(el(doc, "span", {}, "Restore This Version"));
        restBtn.addEventListener("click", async () => {
          try {
            await api.post(`/api/admin/entries/${entry.id}/revisions/${r.id}/restore`, {});
            showMsg(`Restored entry from revision #${r.revision_num_str || r.revision_num} as a new revision.`, false);
            await refreshEntryDetails(entry.id);
            renderDiffPanel();
            renderThreadPanel();
            await loadQueue();
          } catch (err) {
            showMsg(err?.message || "Failed to restore revision.", true);
          }
        });
        li.appendChild(restBtn);
      }
      revList.appendChild(li);
    }
    panelDiff.appendChild(revList);
  }

  async function refreshEntryDetails(entryId) {
    const [revResp, verResp] = await Promise.all([
      api.get(`/api/admin/entries/${entryId}/reviews`),
      api.get(`/api/admin/entries/${entryId}/revisions`),
    ]);
    state.reviews = revResp?.reviews || [];
    state.revisions = verResp?.revisions || [];
    if (state.revisions.length > 0) {
      const latest = state.revisions[0];
      const prev = state.revisions.length > 1 ? state.revisions[1] : state.revisions[0];
      state.toRev = String(latest.revision_num_str || latest.revision_num);
      state.fromRev = String(prev.revision_num_str || prev.revision_num);
      state.diffReport = await api.get(`/api/admin/entries/${entryId}/revisions/diff?from=${encodeURIComponent(state.fromRev)}&to=${encodeURIComponent(state.toRev)}`);
    } else {
      state.diffReport = null;
    }
  }

  async function openEntryDrawer(entry, triggerBtn, openModal = true) {
    state.activeEntry = entry;
    setSafeText(drawerTitle, `Editorial Review · ${entry.title}`);
    try {
      await refreshEntryDetails(entry.id);
    } catch (err) {
      showMsg(err?.message || "Failed to load entry details.", true);
    }
    renderThreadPanel();
    renderDiffPanel();
    if (openModal) {
      openDrawer(drawer, triggerBtn);
    }
  }

  async function loadQueue() {
    try {
      const data = await api.get("/api/admin/editorial/queue");
      state.kpis = data?.kpis || state.kpis;
      state.entries = data?.entries || [];
      state.schedules = data?.schedules || [];
      renderKPIs();
      renderFilters();
      renderTimeline();
      renderQueue();
    } catch (err) {
      showMsg(err?.message || "Failed to load editorial queue.", true);
    }
  }

  renderFilters();
  void loadQueue();

  return {
    dispose() {
      if (drawer.open) closeDrawer(drawer);
    },
  };
}
