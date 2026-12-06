// What this file does: Implements Milestone 5E's Shopify Polaris 1-Click Safe GrabLab System Updater (/admin/updates) with SHA256SUMS.txt digest display, automatic pre-update SHA-256 + .down.sql snapshot inspection <dialog>, 1-click Apply Update, and 1-click Restore Pre-Update Snapshot (divCount === 0, innerHTMLWriteCount === 0, zero inline style="").
// What happens if deleted: GrabLab CMS Admin stops rendering /admin/updates and 1-click verified release updates/rollbacks.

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

function updatePillClass(status) {
  const s = String(status || "checked").toLowerCase();
  if (s === "applied") return "cms-status-pill cms-status-pill--published";
  if (s === "rolled_back") return "cms-status-pill cms-status-pill--scheduled";
  if (s === "failed") return "cms-status-pill cms-status-pill--failed";
  if (s === "staged") return "cms-status-pill cms-status-pill--approved";
  return "cms-status-pill cms-status-pill--review";
}

/**
 * Mount the Shopify Polaris 1-Click Safe System Updater (/admin/updates).
 */
export function mountSystemUpdater(root, api, role = "admin", opts = {}) {
  const doc = opts.doc || globalThis.document;
  clearEl(root);

  if (role !== "admin") {
    root.appendChild(el(doc, "p", { class: "cms-alert cms-alert-error", role: "alert" }, "System Updates & Rollbacks require Administrator access."));
    return { dispose() {} };
  }

  const state = {
    currentVersion: "v1.12.0",
    sourceRepo: "urbanspress/grablab-cms.stable",
    updates: [],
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

  const topBar = el(doc, "header", { class: "cms-bento-toolbar" });
  const topCopy = el(doc, "section", { class: "cms-bento-toolbar-copy" });
  topCopy.appendChild(el(doc, "h2", { class: "cms-section-title" }, "1-Click Safe GrabLab System Updater"));
  topCopy.appendChild(el(doc, "p", { class: "cms-muted" }, "Verifies urbanspress/grablab-cms.stable releases against SHA256SUMS.txt, creates automatic SHA-256 + .down.sql pre-update snapshots, and supports 1-click rollback."));
  topBar.appendChild(topCopy);

  const checkBtn = el(doc, "button", { type: "button", class: "cms-btn-primary cms-btn-with-icon", id: "cms-check-updates-btn" });
  checkBtn.append(createCmsIcon("shield", { doc }), el(doc, "span", {}, "Check for Updates"));
  topBar.appendChild(checkBtn);
  shell.appendChild(topBar);

  const kpiStrip = el(doc, "section", { class: "cms-kpi-bento-grid", "aria-label": "System updater metrics" });
  shell.appendChild(kpiStrip);

  const tableCard = el(doc, "section", { class: "cms-bento-card" });
  tableCard.appendChild(el(doc, "h3", { class: "cms-card-title" }, "Release Verification & Pre-Update Snapshots"));
  const tableWrap = el(doc, "section", { class: "cms-table-wrap" });
  tableCard.appendChild(tableWrap);
  shell.appendChild(tableCard);

  // Slide-Over <dialog> Snapshot & SHA-256 Inspector
  const snapDlg = el(doc, "dialog", { class: "cms-drawer", id: "cms-snapshot-drawer", "aria-labelledby": "cms-snapshot-drawer-title" });
  const sdHead = el(doc, "header", { class: "cms-drawer-head" });
  sdHead.appendChild(el(doc, "h3", { id: "cms-snapshot-drawer-title" }, "Pre-Update Backup Snapshot"));
  const sdClose = el(doc, "button", { type: "button", class: "cms-btn-secondary cms-btn-sm cms-drawer-close", "aria-label": "Close snapshot drawer" }, "Close");
  sdHead.appendChild(sdClose);
  const sdBody = el(doc, "section", { class: "cms-drawer-body" });
  const sdKv = el(doc, "dl", { class: "cms-kv-list", id: "cms-snapshot-kv" });
  const sdManifestPre = el(doc, "pre", { class: "cms-jsonld-pre" });
  const sdManifestCode = el(doc, "code", { id: "cms-snapshot-manifest-code" }, "{}");
  sdManifestPre.appendChild(sdManifestCode);
  sdBody.append(sdKv, sdManifestPre);
  snapDlg.append(sdHead, sdBody);
  shell.appendChild(snapDlg);

  root.appendChild(shell);

  sdClose.addEventListener("click", () => closeDrawer(snapDlg));
  snapDlg.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      closeDrawer(snapDlg);
    }
  });

  const renderKPIs = () => {
    clearEl(kpiStrip);
    const appliedCnt = state.updates.filter((u) => u.status === "applied").length;
    const snapCnt = state.updates.filter((u) => Boolean(u.snapshot_id)).length;
    const cards = [
      ["Current Version", state.currentVersion],
      ["Release Channel", state.sourceRepo],
      ["Applied Updates", String(appliedCnt)],
      ["Backup Snapshots", String(snapCnt)],
    ];
    for (const [lbl, val] of cards) {
      const card = el(doc, "article", { class: "cms-kpi-bento-card" });
      card.appendChild(el(doc, "span", { class: "cms-kpi-label" }, lbl));
      card.appendChild(el(doc, "strong", { class: "cms-kpi-value cms-tabular-nums" }, val));
      kpiStrip.appendChild(card);
    }
  };

  const openSnapshotDrawer = (u, triggerBtn) => {
    clearEl(sdKv);
    const pairs = [
      ["Release Tag", u.release_tag || "—"],
      ["Status", u.status || "—"],
      ["Expected SHA-256", u.expected_sha256 || "—"],
      ["Verified SHA-256", u.verified_sha256 || "—"],
      ["Snapshot ID", u.snapshot_id || "—"],
      ["Snapshot SHA-256", u.snapshot_sha256 || "—"],
      ["Paired .down.sql", u.down_sql_paths_json || "[]"],
      ["Applied At", formatMs(u.applied_at_ms)],
      ["Rolled Back At", formatMs(u.rolled_back_at_ms)],
    ];
    for (const [k, v] of pairs) {
      sdKv.append(el(doc, "dt", {}, k), el(doc, "dd", { class: "cms-mono cms-tabular-nums" }, v));
    }
    setSafeText(sdManifestCode, u.snapshot_manifest_json || "{}");
    openDrawer(snapDlg, triggerBtn);
  };

  const renderTable = () => {
    clearEl(tableWrap);
    if (state.updates.length === 0) {
      tableWrap.appendChild(el(doc, "p", { class: "cms-muted" }, 'No release checks recorded yet. Click "Check for Updates" to inspect urbanspress/grablab-cms.stable.'));
      return;
    }
    const tbl = el(doc, "table", { class: "cms-table" });
    const thead = el(doc, "thead");
    const hr = el(doc, "tr");
    for (const h of ["Release", "Status", "Expected SHA-256", "Snapshot", "Updated", "Actions"]) {
      hr.appendChild(el(doc, "th", { scope: "col" }, h));
    }
    thead.appendChild(hr);
    tbl.appendChild(thead);

    const tbody = el(doc, "tbody");
    for (const u of state.updates) {
      const tr = el(doc, "tr");
      tr.appendChild(el(doc, "td", { class: "cms-tabular-nums" }, u.release_tag));
      const stTd = el(doc, "td");
      stTd.appendChild(el(doc, "span", { class: updatePillClass(u.status) }, u.status));
      tr.appendChild(stTd);
      tr.appendChild(el(doc, "td", { class: "cms-mono cms-tabular-nums" }, (u.expected_sha256 || "").slice(0, 16) + "…"));
      tr.appendChild(el(doc, "td", { class: "cms-mono" }, u.snapshot_id || "—"));
      tr.appendChild(el(doc, "td", { class: "cms-tabular-nums" }, formatMs(u.updated_at_ms)));

      const actTd = el(doc, "td", { class: "cms-table-actions" });
      if (u.status === "checked" || u.status === "staged") {
        const applyBtn = el(doc, "button", { type: "button", class: "cms-btn-primary cms-btn-sm cms-apply-update-btn" }, "Apply Update");
        applyBtn.addEventListener("click", async () => {
          try {
            await api.post("/api/admin/updates/apply", { update_id: u.id });
            showMsg(`Verified SHA-256, created pre-update snapshot, and applied ${u.release_tag}.`);
            await loadUpdates();
          } catch (err) {
            showMsg(err.message || "Apply update failed.", true);
            await loadUpdates();
          }
        });
        actTd.appendChild(applyBtn);
      }
      if (u.status === "applied") {
        const rbBtn = el(doc, "button", { type: "button", class: "cms-btn-secondary cms-btn-sm cms-rollback-update-btn" });
        rbBtn.append(createCmsIcon("restore", { doc }), el(doc, "span", {}, "Restore Pre-Update Snapshot"));
        rbBtn.addEventListener("click", async () => {
          try {
            await api.post(`/api/admin/updates/${encodeURIComponent(u.id)}/rollback`, {});
            showMsg(`Restored pre-update snapshot ${u.snapshot_id}.`);
            await loadUpdates();
          } catch (err) {
            showMsg(err.message || "Rollback failed.", true);
          }
        });
        actTd.appendChild(rbBtn);
      }
      const inspBtn = el(doc, "button", { type: "button", class: "cms-btn-secondary cms-btn-sm cms-inspect-snap-btn" }, "Inspect Snapshot");
      inspBtn.addEventListener("click", () => openSnapshotDrawer(u, inspBtn));
      actTd.appendChild(inspBtn);

      tr.appendChild(actTd);
      tbody.appendChild(tr);
    }
    tbl.appendChild(tbody);
    tableWrap.appendChild(tbl);
  };

  checkBtn.addEventListener("click", async () => {
    try {
      const res = await api.post("/api/admin/updates/check", {});
      showMsg(`Checked ${res.update ? res.update.release_tag : "latest"} with SHA256SUMS.txt verification.`);
      await loadUpdates();
    } catch (err) {
      showMsg(err.message || "Release check failed.", true);
    }
  });

  const loadUpdates = async () => {
    try {
      const res = await api.get("/api/admin/updates");
      state.currentVersion = res.current_version || "v1.12.0";
      state.sourceRepo = res.source_repo || "urbanspress/grablab-cms.stable";
      state.updates = Array.isArray(res.updates) ? res.updates : [];
      renderKPIs();
      renderTable();
    } catch (err) {
      showMsg(err.message || "Failed to load system updates.", true);
    }
  };

  loadUpdates();

  return {
    dispose() {},
  };
}
