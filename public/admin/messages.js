// What this file does: Implements GrabLab CMS's /admin/messages Site Health Scorecard, Preview & Fix blast-radius drawer, #cms-notif-btn live bell feed, and grex_site_memory Brand Brain panel.
// What happens if deleted: /admin/messages and live Grex AI audit notifications in #cms-notif-btn stop rendering.

import { Tabs, signal, effect, setSafeText } from "../grex/grex.js";
import { createCmsIcon, createHealthRing, updateHealthRing } from "./icons.js";

export const SIX_PILLARS = Object.freeze([
  { key: "semantic_html", label: "1. HTML5 Semantic Purity", max: 20 },
  { key: "accessibility", label: "2. WCAG AA/AAA Accessibility", max: 20 },
  { key: "database_money", label: "3. DB & Exact Money Integrity", max: 15 },
  { key: "security", label: "4. Security Posture", max: 15 },
  { key: "asset_speed", label: "5. Core Web Vitals & Asset Hygiene", max: 15 },
  { key: "seo_brand", label: "6. SEO & Brand Completeness", max: 15 },
]);

export const MEMORY_CATEGORIES = Object.freeze([
  "brand_voice",
  "forbidden_terms",
  "visual_rules",
  "content_pillars",
  "architecture_decisions",
  "operator_preferences",
  "tokens_palette",
  "content_structures",
  "audit_decisions",
]);

function el(doc, tag, attrs = {}, text = null) {
  if (String(tag).toLowerCase() === "div") {
    throw new Error("Wrapper <div> elements are strictly forbidden in GrabLab Admin.");
  }
  const node = doc.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "style") {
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

export function formatDeltaLabel(delta) {
  const n = Number.parseInt(String(delta ?? "0"), 10);
  if (!Number.isFinite(n) || n === 0) return "0";
  return n > 0 ? `+${n}` : `${n}`;
}

/**
 * Sync unread audit/build notifications and latest 0-100 Scorecard summary into #cms-notif-btn and #cms-notif-dropdown.
 */
export async function syncNotificationsBell(api, navigateSmoothly = null, doc = globalThis.document) {
  const notifBtn = doc.getElementById("cms-notif-btn");
  const notifDrop = doc.getElementById("cms-notif-dropdown");
  if (!notifBtn || !notifDrop || !api) return null;

  try {
    const data = await api.get("/api/admin/notifications");
    const unread = Number.parseInt(String(data?.unread_count ?? "0"), 10) || 0;

    let badge = doc.getElementById("cms-notif-badge");
    if (!badge) {
      badge = el(doc, "span", { id: "cms-notif-badge", class: "cms-notif-badge", hidden: "" }, "0");
      notifBtn.appendChild(badge);
    }
    if (unread > 0) {
      setSafeText(badge, String(unread > 99 ? "99+" : unread));
      badge.removeAttribute("hidden");
      notifBtn.setAttribute("aria-label", `Notifications (${unread} unread)`);
    } else {
      badge.setAttribute("hidden", "");
      setSafeText(badge, "0");
      notifBtn.setAttribute("aria-label", "Notifications");
    }

    clearEl(notifDrop);
    const head = el(doc, "li", { class: "cms-notif-head" });
    head.appendChild(el(doc, "strong", {}, "Notifications & Site Health"));
    const latest = data?.latest_audit || null;
    if (latest) {
      head.appendChild(
        el(
          doc,
          "small",
          {},
          `Latest Scorecard: ${latest.total_score}/100 (${latest.grade}) · Delta ${formatDeltaLabel(latest.delta_score)}`
        )
      );
    } else {
      head.appendChild(el(doc, "small", {}, "Scheduled Grex AI Audit Feed"));
    }
    notifDrop.appendChild(head);

    const items = Array.isArray(data?.notifications) ? data.notifications.slice(0, 6) : [];
    if (items.length === 0) {
      notifDrop.appendChild(el(doc, "li", { class: "cms-notif-empty" }, "No audit notifications yet."));
    } else {
      for (const item of items) {
        const li = el(doc, "li", { class: item.is_read ? "cms-notif-item is-read" : "cms-notif-item" });
        const link = el(doc, "a", { href: item.action_url || "/admin/messages", class: "cms-topnav-dropdown-link" });
        link.appendChild(el(doc, "strong", {}, item.title));
        li.appendChild(link);
        li.appendChild(el(doc, "small", { class: "cms-muted" }, item.body_text));
        if (!item.is_read) {
          const readBtn = el(doc, "button", { type: "button", class: "cms-btn-secondary cms-notif-read-btn" }, "Mark Read");
          readBtn.addEventListener("click", async (e) => {
            e.preventDefault();
            e.stopPropagation();
            try {
              await api.post(`/api/admin/notifications/${encodeURIComponent(item.id)}/read`, {});
              await syncNotificationsBell(api, navigateSmoothly, doc);
            } catch {
              // Ignore best-effort error
            }
          });
          li.appendChild(readBtn);
        }
        notifDrop.appendChild(li);
      }
    }

    const footerLi = el(doc, "li", { class: "cms-notif-footer" });
    const inboxLink = el(doc, "a", { href: "/admin/messages", class: "cms-topnav-dropdown-link" }, "Open Messages & Site Health Inbox");
    if (typeof navigateSmoothly === "function") {
      inboxLink.addEventListener("click", (e) => {
        e.preventDefault();
        navigateSmoothly("/admin/messages", true);
      });
    }
    footerLi.appendChild(inboxLink);
    notifDrop.appendChild(footerLi);
    return data;
  } catch {
    return null;
  }
}

/**
 * Mount the /admin/messages panel: 0-100 Scorecard, 6-pillar progress bars, Preview & Fix drawer, and Brand & Site Memory.
 */
export function mountMessages(root, api, role, options = {}) {
  const doc = options.doc || globalThis.document;
  const canMutate = role === "admin" || role === "editor";

  const latestAuditSig = signal(options.initialAudit || null);
  const notificationsSig = signal(options.initialNotifications || []);
  const stagedPreviewSig = signal(null);
  const lastAppliedSig = signal(null);
  const memoriesSig = signal(options.initialMemories || []);
  const severityFilterSig = signal("all");
  const memoryCategoryFilterSig = signal("");
  const errSig = signal("");
  const okSig = signal("");

  const shell = el(doc, "section", { id: "cms-messages-shell", class: "cms-stack" });

  const errBox = el(doc, "p", { id: "cms-messages-error", class: "cms-alert cms-alert-error", role: "alert", hidden: "" });
  const okBox = el(doc, "p", { id: "cms-messages-ok", class: "cms-alert cms-alert-ok", role: "status", hidden: "" });
  shell.appendChild(errBox);
  shell.appendChild(okBox);

  // --- Tab 1: Health Scorecard & Audit Feed ---
  const healthPanel = el(doc, "section", { id: "cms-health-panel", class: "cms-stack" });

  const scoreCard = el(doc, "article", { class: "cms-card cms-health-overview" });
  const scoreHead = el(doc, "header", { class: "cms-row" });
  const titleWrap = el(doc, "section", { class: "cms-health-heading-wrap" });
  const h2 = el(doc, "h2", { class: "cms-heading-with-icon" });
  h2.appendChild(createCmsIcon("pulse", { doc, className: "cms-inline-svg" }));
  h2.appendChild(doc.createTextNode(" 0–100 Site Health & Readiness Scorecard"));
  titleWrap.appendChild(h2);
  titleWrap.appendChild(
    el(doc, "p", { class: "cms-muted" }, "Scheduled Grex AI 6-pillar audit feed with exact int64 scoring and one-click Preview & Fix.")
  );
  scoreHead.appendChild(titleWrap);

  const actionWrap = el(doc, "section", { class: "cms-actions-row" });
  const runAuditBtn = el(doc, "button", { id: "cms-run-audit-btn", type: "button", class: "cms-btn" }, "Run Health Audit");
  if (!canMutate) runAuditBtn.setAttribute("disabled", "disabled");
  const refreshBtn = el(doc, "button", { id: "cms-refresh-health-btn", type: "button", class: "cms-btn-secondary" }, "Refresh Feed");
  actionWrap.appendChild(runAuditBtn);
  actionWrap.appendChild(refreshBtn);
  scoreHead.appendChild(actionWrap);
  scoreCard.appendChild(scoreHead);

  const meterRow = el(doc, "section", { class: "cms-health-meter-row" });
  const ringFigure = el(doc, "figure", { class: "cms-health-ring-figure" });
  const ringSvg = createHealthRing({ doc, id: "cms-health-ring", score: 0, label: "Site Health Scorecard (0-100)" });
  const ringCaption = el(doc, "figcaption", { id: "cms-health-ring-caption", class: "cms-muted" }, "No audit recorded yet.");
  ringFigure.appendChild(ringSvg);
  ringFigure.appendChild(ringCaption);
  meterRow.appendChild(ringFigure);

  const summaryWrap = el(doc, "section", { class: "cms-health-summary-wrap" });
  const badgesRow = el(doc, "p", { class: "cms-actions-row" });
  const gradePill = el(doc, "span", { id: "cms-health-grade-pill", class: "cms-badge" }, "Grade —");
  const deltaPill = el(doc, "span", { id: "cms-health-delta-pill", class: "cms-delta-badge" }, "Delta 0");
  badgesRow.appendChild(gradePill);
  badgesRow.appendChild(deltaPill);
  summaryWrap.appendChild(badgesRow);

  const pillarList = el(doc, "ul", { id: "cms-pillar-list", class: "cms-pillar-grid" });
  summaryWrap.appendChild(pillarList);
  meterRow.appendChild(summaryWrap);
  scoreCard.appendChild(meterRow);
  healthPanel.appendChild(scoreCard);

  // Findings Inbox Card
  const findingsCard = el(doc, "article", { class: "cms-card" });
  const findingsHeader = el(doc, "header", { class: "cms-row" });
  const fH3 = el(doc, "h3", { class: "cms-heading-with-icon" });
  fH3.appendChild(createCmsIcon("warn", { doc, className: "cms-inline-svg" }));
  fH3.appendChild(doc.createTextNode(" Actionable Audit Findings"));
  findingsHeader.appendChild(fH3);

  const filterGroup = el(doc, "section", { class: "cms-actions-row", role: "group", "aria-label": "Filter findings by severity" });
  for (const sev of ["all", "critical", "warning", "info"]) {
    const fBtn = el(
      doc,
      "button",
      { type: "button", class: "cms-btn-secondary", "data-severity-filter": sev },
      sev === "all" ? "All" : sev[0].toUpperCase() + sev.slice(1)
    );
    fBtn.addEventListener("click", () => severityFilterSig.set(sev));
    filterGroup.appendChild(fBtn);
  }
  findingsHeader.appendChild(filterGroup);
  findingsCard.appendChild(findingsHeader);

  const findingsList = el(doc, "ul", { id: "cms-health-findings-list", class: "cms-list" });
  findingsCard.appendChild(findingsList);
  healthPanel.appendChild(findingsCard);

  // Blast-Radius & Sandbox Dry-Run Preview Drawer
  const blastDrawer = el(doc, "section", {
    id: "cms-blast-drawer",
    class: "cms-card cms-blast-drawer",
    role: "region",
    "aria-label": "Preview and Fix Blast Radius",
  });
  healthPanel.appendChild(blastDrawer);

  // Notifications Feed Card
  const notifCard = el(doc, "article", { class: "cms-card" });
  notifCard.appendChild(el(doc, "h3", {}, "Audit & Build Notifications"));
  const notifList = el(doc, "ul", { id: "cms-inbox-notif-list", class: "cms-list" });
  notifCard.appendChild(notifList);
  healthPanel.appendChild(notifCard);

  // --- Tab 2: Brand & Site Memory (grex_site_memory) ---
  const memoryPanel = el(doc, "section", { id: "cms-memory-panel", class: "cms-stack" });

  const memHeaderCard = el(doc, "article", { class: "cms-card" });
  const memHeadRow = el(doc, "header", { class: "cms-row" });
  const memH2 = el(doc, "h2", { class: "cms-heading-with-icon" });
  memH2.appendChild(createCmsIcon("memory", { doc, className: "cms-inline-svg" }));
  memH2.appendChild(doc.createTextNode(" Brand & Site Memory (grex_site_memory)"));
  memHeadRow.appendChild(memH2);
  const syncMemBtn = el(doc, "button", { id: "cms-memory-sync-btn", type: "button", class: "cms-btn-secondary" }, "Sync From Workspace");
  if (!canMutate) syncMemBtn.setAttribute("disabled", "disabled");
  memHeadRow.appendChild(syncMemBtn);
  memHeaderCard.appendChild(memHeadRow);
  memHeaderCard.appendChild(
    el(doc, "p", { class: "cms-muted" }, "Inspect, pin, edit, or prune what Grex AI has learned about your brand voice, color tokens, and content rules.")
  );

  // Add memory rule form (zero type="number", zero <div>)
  const memForm = el(doc, "form", { id: "cms-memory-form", class: "grex-form" });
  const catLabel = el(doc, "label", { class: "grex-field" });
  catLabel.appendChild(el(doc, "span", { class: "grex-label" }, "Category"));
  const catSelect = el(doc, "select", { id: "cms-mem-category", name: "category" });
  for (const cat of MEMORY_CATEGORIES) {
    catSelect.appendChild(el(doc, "option", { value: cat }, cat));
  }
  catLabel.appendChild(catSelect);
  memForm.appendChild(catLabel);

  const keyLabel = el(doc, "label", { class: "grex-field" });
  keyLabel.appendChild(el(doc, "span", { class: "grex-label" }, "Rule Key"));
  const keyInput = el(doc, "input", { id: "cms-mem-key", name: "memory_key", type: "text", placeholder: "primary_brand_voice", required: "required" });
  keyLabel.appendChild(keyInput);
  memForm.appendChild(keyLabel);

  const sumLabel = el(doc, "label", { class: "grex-field" });
  sumLabel.appendChild(el(doc, "span", { class: "grex-label" }, "Brand or Content Rule"));
  const sumInput = el(doc, "textarea", { id: "cms-mem-summary", name: "summary_text", rows: "2", placeholder: "Keep tone clear, plain-English, and WCAG AA verified.", required: "required" });
  sumLabel.appendChild(sumInput);
  memForm.appendChild(sumLabel);

  const confLabel = el(doc, "label", { class: "grex-field" });
  confLabel.appendChild(el(doc, "span", { class: "grex-label" }, "Confidence (Basis Points 0–10000)"));
  const confInput = el(doc, "input", { id: "cms-mem-confidence", name: "confidence_bps", type: "text", inputmode: "numeric", value: "9500" });
  confLabel.appendChild(confInput);
  memForm.appendChild(confLabel);

  const pinRow = el(doc, "label", { class: "cms-checkbox-row" });
  const pinChk = el(doc, "input", { id: "cms-mem-pinned", name: "is_pinned", type: "checkbox", checked: "checked" });
  pinRow.appendChild(pinChk);
  pinRow.appendChild(el(doc, "span", {}, "Pin this rule across future Grex AI audits"));
  memForm.appendChild(pinRow);

  const saveMemBtn = el(doc, "button", { id: "cms-mem-save-btn", type: "submit", class: "cms-btn" }, "Save Memory Rule");
  if (!canMutate) saveMemBtn.setAttribute("disabled", "disabled");
  memForm.appendChild(saveMemBtn);
  memHeaderCard.appendChild(memForm);
  memoryPanel.appendChild(memHeaderCard);

  const memListCard = el(doc, "article", { class: "cms-card" });
  const memFilterRow = el(doc, "header", { class: "cms-row" });
  memFilterRow.appendChild(el(doc, "h3", {}, "Stored Brand & Site Rules"));
  const memCatFilter = el(doc, "select", { id: "cms-mem-filter", "aria-label": "Filter memory by category" });
  memCatFilter.appendChild(el(doc, "option", { value: "" }, "All Categories"));
  for (const cat of MEMORY_CATEGORIES) {
    memCatFilter.appendChild(el(doc, "option", { value: cat }, cat));
  }
  memCatFilter.addEventListener("change", () => memoryCategoryFilterSig.set(memCatFilter.value));
  memFilterRow.appendChild(memCatFilter);
  memListCard.appendChild(memFilterRow);

  const memList = el(doc, "ul", { id: "cms-memory-list", class: "cms-list" });
  memListCard.appendChild(memList);
  memoryPanel.appendChild(memListCard);

  const tabs = Tabs(
    {
      id: "cms-messages-tabs",
      props: {
        className: "cms-messages-tabs",
        label: "Messages and Site Health sections",
        tabs: [
          { id: "health", label: "Site Health & Audit Inbox", content: { element: healthPanel } },
          { id: "memory", label: "Brand & Site Memory", content: { element: memoryPanel } },
        ],
      },
    },
    { document: doc }
  );
  shell.appendChild(tabs.element);
  root.appendChild(shell);

  // --- API Helpers ---
  async function loadAll() {
    if (!api) return;
    try {
      const [notifRes, memRes] = await Promise.all([
        api.get("/api/admin/notifications"),
        api.get("/api/grex/memory").catch(() => ({ memories: [] })),
      ]);
      if (notifRes?.latest_audit) latestAuditSig.set(notifRes.latest_audit);
      if (Array.isArray(notifRes?.notifications)) notificationsSig.set(notifRes.notifications);
      if (Array.isArray(memRes?.memories)) memoriesSig.set(memRes.memories);
      await syncNotificationsBell(api, null, doc);
    } catch (err) {
      errSig.set(err?.message || "Failed to load Messages & Site Health data.");
    }
  }

  async function runAuditNow() {
    errSig.set("");
    okSig.set("");
    try {
      const res = await api.post("/api/grex/audits/run", { trigger_kind: "manual", schedule_id: "default-daily" });
      if (res?.audit) {
        latestAuditSig.set(res.audit);
        okSig.set(`Audit complete: ${res.audit.total_score}/100 (Grade ${res.audit.grade}, Delta ${formatDeltaLabel(res.audit.delta_score)}).`);
      }
      await loadAll();
    } catch (err) {
      errSig.set(err?.message || "Failed to run health audit.");
    }
  }

  async function previewFix(findingId) {
    errSig.set("");
    okSig.set("");
    try {
      const res = await api.post(`/api/grex/audits/findings/${encodeURIComponent(findingId)}/preview-fix`, {});
      stagedPreviewSig.set(res);
      okSig.set(`Staged Preview & Fix (${res.snapshot_id}) — projected score ${res.current_total_score} -> ${res.projected_total_score} (${res.projected_delta_str}).`);
    } catch (err) {
      errSig.set(err?.message || "Preview & Fix failed.");
    }
  }

  async function applyStagedFix() {
    const staged = stagedPreviewSig.peek();
    if (!staged) return;
    errSig.set("");
    okSig.set("");
    try {
      const res = await api.post(`/api/grex/audits/findings/${encodeURIComponent(staged.finding_id)}/apply-fix`, {
        snapshot_id: staged.snapshot_id,
        approval_token: staged.approval_token,
        payload_sha256: staged.payload_sha256,
      });
      stagedPreviewSig.set(null);
      lastAppliedSig.set({ snapshot_id: res.snapshot_id, finding_id: res.finding_id, bundle_sha256: res.bundle_sha256 });
      if (res?.audit) latestAuditSig.set(res.audit);
      okSig.set(`Applied snapshot ${res.snapshot_id}. 1-Click Rollback is ready.`);
      await loadAll();
    } catch (err) {
      errSig.set(err?.message || "Apply Fix failed.");
    }
  }

  async function restoreSnapshot(snapshotId) {
    errSig.set("");
    okSig.set("");
    try {
      const res = await api.post(`/api/grex/snapshots/${encodeURIComponent(snapshotId)}/restore`, {});
      lastAppliedSig.set(null);
      if (res?.audit) latestAuditSig.set(res.audit);
      okSig.set(`Restored SHA-256 snapshot ${snapshotId} cleanly.`);
      await loadAll();
    } catch (err) {
      errSig.set(err?.message || "Snapshot rollback failed.");
    }
  }

  // --- Effects ---
  const dispAlerts = effect(() => {
    const eMsg = errSig.get();
    if (eMsg) {
      errBox.removeAttribute("hidden");
      setSafeText(errBox, eMsg);
    } else {
      errBox.setAttribute("hidden", "");
      setSafeText(errBox, "");
    }
    const oMsg = okSig.get();
    if (oMsg) {
      okBox.removeAttribute("hidden");
      setSafeText(okBox, oMsg);
    } else {
      okBox.setAttribute("hidden", "");
      setSafeText(okBox, "");
    }
  });

  const dispHealth = effect(() => {
    const audit = latestAuditSig.get();
    if (!audit) {
      updateHealthRing(ringSvg, 0);
      setSafeText(ringCaption, "Click Run Health Audit to score your live site across 6 pillars.");
      setSafeText(gradePill, "Grade —");
      setSafeText(deltaPill, "Delta 0");
      deltaPill.setAttribute("class", "cms-delta-badge");
      clearEl(pillarList);
      for (const p of SIX_PILLARS) {
        const li = el(doc, "li", { class: "cms-pillar-item" });
        li.appendChild(el(doc, "strong", {}, p.label));
        li.appendChild(el(doc, "progress", { class: "cms-pillar-progress", max: String(p.max), value: "0" }));
        li.appendChild(el(doc, "span", { class: "cms-muted" }, `0 / ${p.max}`));
        pillarList.appendChild(li);
      }
      clearEl(findingsList);
      findingsList.appendChild(el(doc, "li", { class: "cms-muted" }, "No audit findings recorded yet."));
      return;
    }

    updateHealthRing(ringSvg, audit.total_score);
    setSafeText(
      ringCaption,
      `Score ${audit.total_score}/100 · ${audit.trigger_kind} run by ${audit.worker_id}`
    );
    setSafeText(gradePill, `Grade ${audit.grade}`);
    const dNum = Number.parseInt(String(audit.delta_score ?? "0"), 10) || 0;
    setSafeText(deltaPill, `Delta ${formatDeltaLabel(dNum)}`);
    deltaPill.setAttribute(
      "class",
      dNum > 0 ? "cms-delta-badge cms-delta-pos" : dNum < 0 ? "cms-delta-badge cms-delta-neg" : "cms-delta-badge"
    );

    clearEl(pillarList);
    const pList = Array.isArray(audit.pillar_scores) ? audit.pillar_scores : [];
    for (const p of pList) {
      const li = el(doc, "li", { class: "cms-pillar-item" });
      li.appendChild(el(doc, "strong", {}, p.label));
      li.appendChild(el(doc, "progress", { class: "cms-pillar-progress", max: String(p.max_score), value: String(p.score) }));
      li.appendChild(el(doc, "span", {}, `${p.score} / ${p.max_score}`));
      pillarList.appendChild(li);
    }

    clearEl(findingsList);
    const sevFilter = severityFilterSig.get();
    const rawFindings = Array.isArray(audit.findings) ? audit.findings : [];
    const shown = sevFilter === "all" ? rawFindings : rawFindings.filter((f) => f.severity === sevFilter);
    if (shown.length === 0) {
      findingsList.appendChild(el(doc, "li", { class: "cms-muted" }, "No matching findings in this view."));
    } else {
      for (const f of shown) {
        const li = el(doc, "li", { class: "cms-row cms-finding-item" });
        const copyCol = el(doc, "section", { class: "cms-finding-copy" });
        const headLine = el(doc, "p", { class: "cms-finding-meta" });
        headLine.appendChild(el(doc, "span", { class: `cms-severity-badge cms-sev-${f.severity || "info"}` }, String(f.severity || "info").toUpperCase()));
        headLine.appendChild(el(doc, "strong", {}, ` ${f.pillar} · ${f.target_ref}`));
        copyCol.appendChild(headLine);
        copyCol.appendChild(el(doc, "p", {}, `${f.plain_english_summary} (+${f.estimated_score_gain} pts · ${f.status})`));
        li.appendChild(copyCol);

        if (f.fixable && f.status !== "resolved" && canMutate) {
          const previewBtn = el(
            doc,
            "button",
            { type: "button", class: "cms-btn-secondary", "data-preview-fix-id": f.finding_id },
            "Preview & Fix"
          );
          previewBtn.addEventListener("click", () => void previewFix(f.finding_id));
          li.appendChild(previewBtn);
        } else if (f.snapshot_id && f.status === "resolved" && canMutate) {
          const rbBtn = el(
            doc,
            "button",
            { type: "button", class: "cms-btn-secondary", "data-rollback-snapshot": f.snapshot_id },
            "1-Click Rollback"
          );
          rbBtn.addEventListener("click", () => void restoreSnapshot(f.snapshot_id));
          li.appendChild(rbBtn);
        }
        findingsList.appendChild(li);
      }
    }
  });

  const dispBlast = effect(() => {
    clearEl(blastDrawer);
    const staged = stagedPreviewSig.get();
    const lastApplied = lastAppliedSig.get();

    const dTitle = el(doc, "h3", { class: "cms-heading-with-icon" });
    dTitle.appendChild(createCmsIcon("shield", { doc, className: "cms-inline-svg" }));
    dTitle.appendChild(doc.createTextNode(" Preview & Fix — Blast-Radius & Sandbox Dry-Run"));
    blastDrawer.appendChild(dTitle);

    if (staged) {
      blastDrawer.appendChild(
        el(
          doc,
          "p",
          {},
          `Snapshot ${staged.snapshot_id} · Severity: ${staged.severity} · Projected Score: ${staged.current_total_score} -> ${staged.projected_total_score} (${staged.projected_delta_str}, Grade ${staged.projected_grade})`
        )
      );
      const changesUl = el(doc, "ul", { class: "cms-list" });
      for (const tc of staged.table_changes || []) {
        changesUl.appendChild(el(doc, "li", {}, `[Table ${tc.table}] ${tc.operation} ${tc.key}: "${tc.before}" -> "${tc.after}"`));
      }
      for (const fc of staged.file_changes || []) {
        changesUl.appendChild(el(doc, "li", {}, `[Target ${fc.path}] ${fc.change}`));
      }
      for (const warn of staged.regression_warnings || []) {
        changesUl.appendChild(el(doc, "li", { class: "cms-muted" }, `Safety note: ${warn}`));
      }
      blastDrawer.appendChild(changesUl);

      const applyBtn = el(doc, "button", { id: "cms-apply-fix-btn", type: "button", class: "cms-btn" }, "Approve & Apply Fix (SHA-256)");
      applyBtn.addEventListener("click", () => void applyStagedFix());
      blastDrawer.appendChild(applyBtn);
      return;
    }

    if (lastApplied) {
      blastDrawer.appendChild(
        el(doc, "p", {}, `Applied snapshot ${lastApplied.snapshot_id} (SHA-256: ${lastApplied.bundle_sha256}).`)
      );
      const rbBtn = el(doc, "button", { id: "cms-rollback-fix-btn", type: "button", class: "cms-btn-secondary" }, "1-Click Rollback");
      rbBtn.addEventListener("click", () => void restoreSnapshot(lastApplied.snapshot_id));
      blastDrawer.appendChild(rbBtn);
      return;
    }

    blastDrawer.appendChild(
      el(doc, "p", { class: "cms-muted" }, "Select Preview & Fix on any audit finding to inspect table/file changes, regression warnings, and atomic SHA-256 rollback.")
    );
  });

  const dispNotifs = effect(() => {
    clearEl(notifList);
    const list = notificationsSig.get();
    if (!list || list.length === 0) {
      notifList.appendChild(el(doc, "li", { class: "cms-muted" }, "No audit notifications yet."));
      return;
    }
    for (const n of list) {
      const li = el(doc, "li", { class: n.is_read ? "cms-row is-read" : "cms-row" });
      const txt = el(doc, "section");
      txt.appendChild(el(doc, "strong", {}, n.title));
      txt.appendChild(el(doc, "p", { class: "cms-muted" }, n.body_text));
      li.appendChild(txt);
      if (!n.is_read) {
        const readBtn = el(doc, "button", { type: "button", class: "cms-btn-secondary" }, "Mark Read");
        readBtn.addEventListener("click", async () => {
          try {
            await api.post(`/api/admin/notifications/${encodeURIComponent(n.id)}/read`, {});
            await loadAll();
          } catch (err) {
            errSig.set(err?.message || "Failed to mark notification read.");
          }
        });
        li.appendChild(readBtn);
      }
      notifList.appendChild(li);
    }
  });

  const dispMemory = effect(() => {
    clearEl(memList);
    const cat = memoryCategoryFilterSig.get();
    const allMems = memoriesSig.get();
    const shown = cat ? allMems.filter((m) => m.category === cat) : allMems;
    if (!shown || shown.length === 0) {
      memList.appendChild(el(doc, "li", { class: "cms-muted" }, "No Brand & Site Memory rules recorded yet."));
      return;
    }
    for (const m of shown) {
      const li = el(doc, "li", { class: "cms-row cms-memory-item" });
      const info = el(doc, "section");
      const title = el(doc, "strong", {}, `[${m.category}] ${m.memory_key}${m.is_pinned ? " · Pinned" : ""} (${m.confidence_bps} bps)`);
      info.appendChild(title);
      info.appendChild(el(doc, "p", { class: "cms-muted" }, m.summary_text));
      li.appendChild(info);

      if (canMutate) {
        const btns = el(doc, "section", { class: "cms-actions-row" });
        const pinBtn = el(doc, "button", { type: "button", class: "cms-btn-secondary", "data-pin-memory": m.memory_id }, m.is_pinned ? "Unpin" : "Pin");
        pinBtn.addEventListener("click", async () => {
          try {
            await api.post(`/api/grex/memory/${encodeURIComponent(m.memory_id)}/pin`, { is_pinned: !m.is_pinned });
            await loadAll();
          } catch (err) {
            errSig.set(err?.message || "Failed to update memory pin.");
          }
        });
        const delBtn = el(doc, "button", { type: "button", class: "cms-btn-danger", "data-delete-memory": m.memory_id }, "Prune");
        delBtn.addEventListener("click", async () => {
          try {
            await api.del(`/api/grex/memory/${encodeURIComponent(m.memory_id)}`);
            await loadAll();
          } catch (err) {
            errSig.set(err?.message || "Failed to prune memory.");
          }
        });
        btns.appendChild(pinBtn);
        btns.appendChild(delBtn);
        li.appendChild(btns);
      }
      memList.appendChild(li);
    }
  });

  // --- Event Bindings ---
  runAuditBtn.addEventListener("click", () => void runAuditNow());
  refreshBtn.addEventListener("click", () => void loadAll());
  syncMemBtn.addEventListener("click", async () => {
    errSig.set("");
    okSig.set("");
    try {
      const res = await api.post("/api/grex/memory/sync", {});
      if (Array.isArray(res?.memories)) memoriesSig.set(res.memories);
      okSig.set(`Synced ${res?.synced_count ?? 0} workspace memory rule(s).`);
    } catch (err) {
      errSig.set(err?.message || "Workspace memory sync failed.");
    }
  });
  memForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    errSig.set("");
    okSig.set("");
    const confStr = String(confInput.value || "").trim();
    if (!/^\d+$/.test(confStr)) {
      errSig.set("Confidence must be an exact integer between 0 and 10000.");
      return;
    }
    try {
      await api.post("/api/grex/memory", {
        category: catSelect.value,
        memory_key: keyInput.value,
        summary_text: sumInput.value,
        confidence_bps: confStr,
        is_pinned: Boolean(pinChk.checked),
      });
      keyInput.value = "";
      sumInput.value = "";
      okSig.set("Saved Brand & Site Memory rule.");
      await loadAll();
    } catch (err) {
      errSig.set(err?.message || "Failed to save memory rule.");
    }
  });

  void loadAll();

  return {
    tabs,
    dispose() {
      dispAlerts();
      dispHealth();
      dispBlast();
      dispNotifs();
      dispMemory();
      tabs.dispose();
    },
  };
}
