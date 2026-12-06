// What this file does: Implements Milestone 5A's Shopify Polaris Submissions Inbox (/admin/forms) and 3-Pane Wix Studio Visual Form Builder (/admin/forms/:id/builder) using pure semantic HTML5 (divCount === 0, innerHTMLWriteCount === 0, zero inline style="").
// What happens if deleted: GrabLab CMS Admin stops rendering the Visual Form Builder, Submissions Inbox, and Slide-Over Submission Drawer.

import { setSafeText } from "../grex/grex.js";
import { createCmsIcon } from "./icons.js";

export const FIELD_PALETTE = Object.freeze([
  { field_type: "text", label: "Single Line Text", default_key: "full_name", placeholder: "Ada Lovelace" },
  { field_type: "email", label: "Email Address", default_key: "email", placeholder: "ada@example.com" },
  { field_type: "textarea", label: "Long Message", default_key: "message", placeholder: "Write your message..." },
  { field_type: "int64", label: "Numeric (int64)", default_key: "quantity", placeholder: "1" },
  { field_type: "select", label: "Dropdown Select", default_key: "topic", options: ["General", "Sales", "Support"] },
  { field_type: "radio", label: "Radio Choice", default_key: "priority", options: ["Normal", "Urgent"] },
  { field_type: "checkbox", label: "Checkbox Consent", default_key: "consent" },
  { field_type: "date", label: "Date Picker", default_key: "preferred_date" },
  { field_type: "url", label: "Website URL", default_key: "website_url", placeholder: "https://example.com" },
  { field_type: "tel", label: "Phone Number", default_key: "phone", placeholder: "+1 555 0100" },
  { field_type: "hidden", label: "Hidden Metadata", default_key: "source_ref" },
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
  const label = prefix ? `${prefix}: ${norm}` : norm.replace(/_/g, " ");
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

function slugifyTitle(raw) {
  return String(raw || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

/**
 * Mount the Shopify Polaris Forms Directory & Submissions Inbox (/admin/forms).
 */
export function mountForms(root, api, role = "admin", opts = {}) {
  const doc = opts.doc || globalThis.document;
  clearEl(root);

  if (role !== "admin" && role !== "editor") {
    root.appendChild(el(doc, "p", { class: "cms-alert cms-alert-error", role: "alert" }, "Forms management requires Admin or Editor access."));
    return { dispose() {} };
  }

  const state = {
    forms: [],
    selectedFormId: opts.initialFormId || "",
    submissions: [],
    statusFilter: "",
    activeSub: null,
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

  // Top Polaris Action Bar + KPI Bento Strip
  const topBar = el(doc, "header", { class: "cms-bento-toolbar" });
  const topLeft = el(doc, "section", { class: "cms-bento-toolbar-copy" });
  topLeft.appendChild(el(doc, "h2", { class: "cms-section-title" }, "Forms & Submissions Inbox"));
  topLeft.appendChild(el(doc, "p", { class: "cms-muted" }, "Build semantic forms, inspect spam-filtered submissions, and replay signed webhooks."));
  topBar.appendChild(topLeft);

  const newFormBtn = el(doc, "button", { type: "button", class: "cms-btn-primary cms-btn-with-icon" });
  newFormBtn.appendChild(createCmsIcon("plus", { doc }));
  newFormBtn.appendChild(el(doc, "span", {}, "New Form"));
  topBar.appendChild(newFormBtn);
  shell.appendChild(topBar);

  const kpiStrip = el(doc, "section", { class: "cms-kpi-bento-grid", "aria-label": "Forms overview metrics" });
  shell.appendChild(kpiStrip);

  // Forms Cards Strip + Submissions Inbox Card
  const workspaceGrid = el(doc, "section", { class: "cms-polaris-split" });
  const formsCard = el(doc, "section", { class: "cms-bento-card" });
  formsCard.appendChild(el(doc, "h3", { class: "cms-card-title" }, "Your Forms"));
  const formsList = el(doc, "ul", { class: "cms-forms-card-list", "aria-label": "Configured forms" });
  formsCard.appendChild(formsList);
  workspaceGrid.appendChild(formsCard);

  const inboxCard = el(doc, "section", { class: "cms-bento-card" });
  const inboxHead = el(doc, "header", { class: "cms-inbox-head" });
  const inboxTitle = el(doc, "h3", { class: "cms-card-title" }, "Submissions Inbox");
  inboxHead.appendChild(inboxTitle);
  const csvLink = el(doc, "a", { class: "cms-btn-secondary cms-btn-with-icon", href: "#", hidden: "" });
  csvLink.appendChild(createCmsIcon("download", { doc }));
  csvLink.appendChild(el(doc, "span", {}, "Export CSV"));
  inboxHead.appendChild(csvLink);
  inboxCard.appendChild(inboxHead);

  const filterBar = el(doc, "nav", { class: "cms-filter-pills", "aria-label": "Filter submissions by status" });
  const filters = [
    { key: "", label: "All" },
    { key: "unread", label: "Unread" },
    { key: "read", label: "Read" },
    { key: "archived", label: "Archived" },
    { key: "spam", label: "Spam" },
  ];
  const filterBtns = new Map();
  for (const f of filters) {
    const b = el(doc, "button", { type: "button", class: f.key === "" ? "cms-filter-pill is-active" : "cms-filter-pill" }, f.label);
    b.addEventListener("click", () => {
      state.statusFilter = f.key;
      for (const [k, btn] of filterBtns.entries()) {
        btn.classList.toggle("is-active", k === f.key);
      }
      loadSubmissions();
    });
    filterBtns.set(f.key, b);
    filterBar.appendChild(b);
  }
  inboxCard.appendChild(filterBar);

  const subTableWrap = el(doc, "section", { class: "cms-table-wrap" });
  inboxCard.appendChild(subTableWrap);
  workspaceGrid.appendChild(inboxCard);
  shell.appendChild(workspaceGrid);

  // Slide-Over Dialog 1: Create New Form
  const createDlg = el(doc, "dialog", { class: "cms-drawer", "aria-labelledby": "cms-new-form-title" });
  const createHead = el(doc, "header", { class: "cms-drawer-head" });
  createHead.appendChild(el(doc, "h3", { id: "cms-new-form-title" }, "Create New Visual Form"));
  const createClose = el(doc, "button", { type: "button", class: "cms-icon-btn cms-drawer-close", "aria-label": "Close new form drawer" });
  createClose.appendChild(createCmsIcon("close", { doc }));
  createClose.addEventListener("click", () => closeDrawer(createDlg));
  createHead.appendChild(createClose);
  createDlg.appendChild(createHead);

  const createFormEl = el(doc, "form", { class: "cms-drawer-body" });
  const fsetNew = el(doc, "fieldset", { class: "cms-inspector-fieldset" });
  fsetNew.appendChild(el(doc, "legend", {}, "Form Details"));
  const titleLbl = el(doc, "label", { for: "nf-title" }, "Form Title");
  const titleIn = el(doc, "input", { id: "nf-title", type: "text", required: "", placeholder: "Contact Us" });
  const slugLbl = el(doc, "label", { for: "nf-slug" }, "Public Slug (/forms/<slug>)");
  const slugIn = el(doc, "input", { id: "nf-slug", type: "text", required: "", placeholder: "contact-us" });
  titleIn.addEventListener("input", () => {
    if (!slugIn.dataset.touched) {
      slugIn.value = slugifyTitle(titleIn.value);
    }
  });
  slugIn.addEventListener("input", () => {
    slugIn.dataset.touched = "1";
  });
  const descLbl = el(doc, "label", { for: "nf-desc" }, "Description");
  const descIn = el(doc, "textarea", { id: "nf-desc", placeholder: "Short description shown above the form..." });
  const saveNewBtn = el(doc, "button", { type: "submit", class: "cms-btn-primary" }, "Create & Open 3-Pane Builder");
  fsetNew.append(titleLbl, titleIn, slugLbl, slugIn, descLbl, descIn, saveNewBtn);
  createFormEl.appendChild(fsetNew);
  createDlg.appendChild(createFormEl);
  createDlg.addEventListener("cancel", (e) => {
    e.preventDefault();
    closeDrawer(createDlg);
  });
  shell.appendChild(createDlg);

  // Slide-Over Dialog 2: Submission Detail Drawer
  const subDlg = el(doc, "dialog", { class: "cms-drawer", "aria-labelledby": "cms-sub-drawer-title" });
  const subDlgHead = el(doc, "header", { class: "cms-drawer-head" });
  subDlgHead.appendChild(el(doc, "h3", { id: "cms-sub-drawer-title" }, "Submission Detail"));
  const subDlgClose = el(doc, "button", { type: "button", class: "cms-icon-btn cms-drawer-close", "aria-label": "Close submission drawer" });
  subDlgClose.appendChild(createCmsIcon("close", { doc }));
  subDlgClose.addEventListener("click", () => closeDrawer(subDlg));
  subDlgHead.appendChild(subDlgClose);
  subDlg.appendChild(subDlgHead);
  const subDlgBody = el(doc, "section", { class: "cms-drawer-body" });
  subDlg.appendChild(subDlgBody);
  subDlg.addEventListener("cancel", (e) => {
    e.preventDefault();
    closeDrawer(subDlg);
  });
  shell.appendChild(subDlg);

  root.appendChild(shell);

  newFormBtn.addEventListener("click", () => openDrawer(createDlg, newFormBtn));

  createFormEl.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const res = await api.post("/api/admin/forms", {
        title: titleIn.value.trim(),
        slug: slugIn.value.trim(),
        description: descIn.value.trim(),
        status: "published",
      });
      const newId = res?.form?.id;
      closeDrawer(createDlg);
      if (newId && globalThis.location) {
        globalThis.location.assign(`/admin/forms/${encodeURIComponent(newId)}/builder`);
      }
    } catch (err) {
      showMsg(err?.message || "Failed to create form.", true);
    }
  });

  function renderKpis() {
    clearEl(kpiStrip);
    const forms = state.forms;
    let totalSubs = 0;
    let totalUnread = 0;
    let totalDelivered = 0;
    let totalSpam = 0;
    for (const f of forms) {
      totalSubs += Number(f.submission_count || 0);
      totalUnread += Number(f.unread_count || 0);
      totalDelivered += Number(f.delivered_count || 0);
      totalSpam += Number(f.spam_count || 0);
    }
    const cards = [
      { label: "Total Forms", value: String(forms.length) },
      { label: "Unread Inbox", value: String(totalUnread) },
      { label: "Total Submissions", value: String(totalSubs) },
      { label: "Delivered Webhooks", value: String(totalDelivered) },
      { label: "Spam Blocked", value: String(totalSpam) },
    ];
    for (const c of cards) {
      const card = el(doc, "article", { class: "cms-kpi-bento-card" });
      card.appendChild(el(doc, "span", { class: "cms-kpi-label" }, c.label));
      card.appendChild(el(doc, "strong", { class: "cms-kpi-value cms-tabular-nums" }, c.value));
      kpiStrip.appendChild(card);
    }
  }

  function renderFormsList() {
    clearEl(formsList);
    if (state.forms.length === 0) {
      formsList.appendChild(el(doc, "li", { class: "cms-muted" }, "No forms created yet. Click New Form to start in the 3-Pane Studio."));
      return;
    }
    for (const f of state.forms) {
      const active = f.id === state.selectedFormId;
      const li = el(doc, "li", { class: active ? "cms-form-item is-selected" : "cms-form-item" });
      const head = el(doc, "header", { class: "cms-form-item-head" });
      const selectBtn = el(doc, "button", { type: "button", class: "cms-form-select-btn" }, f.title);
      selectBtn.addEventListener("click", () => {
        state.selectedFormId = f.id;
        renderFormsList();
        loadSubmissions();
      });
      head.appendChild(selectBtn);
      head.appendChild(statusPill(doc, f.status));
      li.appendChild(head);

      const meta = el(doc, "p", { class: "cms-muted cms-tabular-nums" }, `/${f.slug} · ${f.submission_count_str || f.submission_count} submissions · ${f.unread_count_str || f.unread_count} unread`);
      li.appendChild(meta);

      const acts = el(doc, "nav", { class: "cms-form-item-actions", "aria-label": `Actions for ${f.title}` });
      const builderLink = el(doc, "a", { href: `/admin/forms/${encodeURIComponent(f.id)}/builder`, class: "cms-btn-secondary cms-btn-sm" }, "3-Pane Builder");
      acts.appendChild(builderLink);
      if (f.status === "published") {
        acts.appendChild(el(doc, "a", { href: f.public_url, target: "_blank", rel: "noopener", class: "cms-btn-secondary cms-btn-sm" }, "View Public"));
      }
      const delBtn = el(doc, "button", { type: "button", class: "cms-btn-danger cms-btn-sm" }, "Delete");
      delBtn.addEventListener("click", async () => {
        try {
          await api.delete(`/api/admin/forms/${encodeURIComponent(f.id)}`);
          showMsg(`Deleted form "${f.title}".`);
          if (state.selectedFormId === f.id) state.selectedFormId = "";
          await loadForms();
        } catch (err) {
          showMsg(err?.message || "Delete failed.", true);
        }
      });
      acts.appendChild(delBtn);
      li.appendChild(acts);
      formsList.appendChild(li);
    }
  }

  function renderSubmissionDrawer(sub, triggerBtn) {
    state.activeSub = sub;
    clearEl(subDlgBody);

    const metaSection = el(doc, "section", { class: "cms-drawer-meta" });
    metaSection.appendChild(statusPill(doc, sub.status));
    metaSection.appendChild(statusPill(doc, sub.webhook_status, "Webhook"));
    metaSection.appendChild(el(doc, "time", { class: "cms-muted cms-tabular-nums" }, formatMs(sub.created_at_ms)));
    subDlgBody.appendChild(metaSection);

    const dl = el(doc, "dl", { class: "cms-kv-list" });
    for (const [k, v] of Object.entries(sub.payload || {})) {
      dl.appendChild(el(doc, "dt", {}, k));
      dl.appendChild(el(doc, "dd", {}, String(v ?? "")));
    }
    dl.appendChild(el(doc, "dt", {}, "Payload SHA-256"));
    dl.appendChild(el(doc, "dd", { class: "cms-mono" }, sub.payload_sha256 || ""));
    dl.appendChild(el(doc, "dt", {}, "Webhook HTTP / Attempts"));
    dl.appendChild(el(doc, "dd", { class: "cms-tabular-nums" }, `${sub.webhook_http_code_str || sub.webhook_http_code} · ${sub.webhook_attempts_str || sub.webhook_attempts} attempt(s)`));
    if (sub.webhook_last_error) {
      dl.appendChild(el(doc, "dt", {}, "Last Webhook Error"));
      dl.appendChild(el(doc, "dd", { class: "cms-danger-text" }, sub.webhook_last_error));
    }
    subDlgBody.appendChild(dl);

    const actions = el(doc, "footer", { class: "cms-drawer-actions" });
    for (const targetSt of ["read", "unread", "archived", "spam"]) {
      if (sub.status === targetSt) continue;
      const btn = el(doc, "button", { type: "button", class: "cms-btn-secondary" }, `Mark ${targetSt}`);
      btn.addEventListener("click", async () => {
        try {
          const res = await api.patch(`/api/admin/forms/${encodeURIComponent(sub.form_id)}/submissions/${encodeURIComponent(sub.id)}`, { status: targetSt });
          showMsg(`Submission marked ${targetSt}.`);
          await loadForms();
          renderSubmissionDrawer(res.submission, triggerBtn);
        } catch (err) {
          showMsg(err?.message || "Failed to update submission.", true);
        }
      });
      actions.appendChild(btn);
    }

    const replayBtn = el(doc, "button", { type: "button", class: "cms-btn-primary cms-btn-with-icon" });
    replayBtn.appendChild(createCmsIcon("replay", { doc }));
    replayBtn.appendChild(el(doc, "span", {}, "Replay Webhook"));
    replayBtn.addEventListener("click", async () => {
      try {
        const res = await api.post(`/api/admin/forms/${encodeURIComponent(sub.form_id)}/submissions/${encodeURIComponent(sub.id)}/replay-webhook`, {});
        showMsg(`Webhook replay: ${res?.webhook_result?.status || "done"} (HTTP ${res?.webhook_result?.http_code || 0}).`);
        await loadForms();
        renderSubmissionDrawer(res.submission, triggerBtn);
      } catch (err) {
        showMsg(err?.message || "Webhook replay failed.", true);
      }
    });
    actions.appendChild(replayBtn);
    subDlgBody.appendChild(actions);

    openDrawer(subDlg, triggerBtn);
  }

  function renderSubmissionsTable() {
    clearEl(subTableWrap);
    const activeForm = state.forms.find((f) => f.id === state.selectedFormId);
    if (!activeForm) {
      setSafeText(inboxTitle, "Submissions Inbox");
      csvLink.setAttribute("hidden", "");
      subTableWrap.appendChild(el(doc, "p", { class: "cms-muted" }, "Select or create a form to inspect submissions."));
      return;
    }
    setSafeText(inboxTitle, `Inbox: ${activeForm.title}`);
    csvLink.removeAttribute("hidden");
    csvLink.setAttribute("href", `/api/admin/forms/${encodeURIComponent(activeForm.id)}/submissions.csv`);
    csvLink.setAttribute("download", `${activeForm.slug}-submissions.csv`);

    if (state.submissions.length === 0) {
      subTableWrap.appendChild(el(doc, "p", { class: "cms-muted" }, "No submissions match this filter."));
      return;
    }

    const tbl = el(doc, "table", { class: "cms-table" });
    const thead = el(doc, "thead");
    const hr = el(doc, "tr");
    for (const col of ["Submission", "Status", "Webhook", "Attempts", "Received", "Inspect"]) {
      hr.appendChild(el(doc, "th", { scope: "col" }, col));
    }
    thead.appendChild(hr);
    tbl.appendChild(thead);

    const tbody = el(doc, "tbody");
    for (const sub of state.submissions) {
      const tr = el(doc, "tr");
      const previewTxt = Object.entries(sub.payload || {})
        .filter(([k]) => !k.startsWith("_"))
        .slice(0, 2)
        .map(([k, v]) => `${k}: ${v}`)
        .join(" · ") || sub.id;
      tr.appendChild(el(doc, "td", {}, previewTxt));
      const tdSt = el(doc, "td");
      tdSt.appendChild(statusPill(doc, sub.status));
      tr.appendChild(tdSt);
      const tdWh = el(doc, "td");
      tdWh.appendChild(statusPill(doc, sub.webhook_status));
      tr.appendChild(tdWh);
      tr.appendChild(el(doc, "td", { class: "cms-tabular-nums" }, String(sub.webhook_attempts_str || sub.webhook_attempts || 0)));
      tr.appendChild(el(doc, "td", { class: "cms-tabular-nums" }, formatMs(sub.created_at_ms)));
      const tdAct = el(doc, "td");
      const openBtn = el(doc, "button", { type: "button", class: "cms-btn-secondary cms-btn-sm" }, "Inspect");
      openBtn.addEventListener("click", () => renderSubmissionDrawer(sub, openBtn));
      tdAct.appendChild(openBtn);
      tr.appendChild(tdAct);
      tbody.appendChild(tr);
    }
    tbl.appendChild(tbody);
    subTableWrap.appendChild(tbl);
  }

  async function loadSubmissions() {
    if (!state.selectedFormId) {
      state.submissions = [];
      renderSubmissionsTable();
      return;
    }
    try {
      const qs = state.statusFilter ? `?status=${encodeURIComponent(state.statusFilter)}` : "";
      const res = await api.get(`/api/admin/forms/${encodeURIComponent(state.selectedFormId)}/submissions${qs}`);
      state.submissions = Array.isArray(res?.submissions) ? res.submissions : [];
      renderSubmissionsTable();
    } catch (err) {
      showMsg(err?.message || "Failed to load submissions.", true);
    }
  }

  async function loadForms() {
    try {
      const res = await api.get("/api/admin/forms");
      if (res && res.schema_ready === false) {
        showMsg("Milestone 5A schema 008 or secondary power DB grant is not active yet.", true);
        return;
      }
      state.forms = Array.isArray(res?.forms) ? res.forms : [];
      if (!state.selectedFormId && state.forms.length > 0) {
        state.selectedFormId = state.forms[0].id;
      }
      renderKpis();
      renderFormsList();
      await loadSubmissions();
    } catch (err) {
      showMsg(err?.message || "Failed to load forms.", true);
    }
  }

  loadForms();
  return { dispose() {} };
}

/**
 * Mount the 3-Pane Wix Studio Visual Form Builder (/admin/forms/:id/builder).
 */
export function mountFormBuilder(root, api, role = "admin", formId = "", opts = {}) {
  const doc = opts.doc || globalThis.document;
  clearEl(root);

  if (role !== "admin" && role !== "editor") {
    root.appendChild(el(doc, "p", { class: "cms-alert cms-alert-error", role: "alert" }, "Form builder requires Admin or Editor access."));
    return { dispose() {} };
  }

  const state = {
    form: null,
    fields: [],
    selectedIdx: -1,
    inspectorTab: "field",
  };

  const shell = el(doc, "section", { class: "cms-polaris-shell" });
  const alertBox = el(doc, "p", { class: "cms-alert", role: "status", hidden: "" });
  shell.appendChild(alertBox);

  const showMsg = (msg, isError = false) => {
    if (!msg) {
      alertBox.setAttribute("hidden", "");
      return;
    }
    alertBox.className = isError ? "cms-alert cms-alert-error" : "cms-alert cms-alert-ok";
    alertBox.setAttribute("role", isError ? "alert" : "status");
    alertBox.removeAttribute("hidden");
    setSafeText(alertBox, msg);
  };

  // Builder Header Bar
  const topBar = el(doc, "header", { class: "cms-bento-toolbar" });
  const leftHead = el(doc, "section", { class: "cms-bento-toolbar-copy" });
  leftHead.appendChild(el(doc, "a", { href: "/admin/forms", class: "cms-btn-secondary cms-btn-sm" }, "← All Forms"));
  const formHeading = el(doc, "h2", { class: "cms-section-title" }, "Visual Form Studio");
  leftHead.appendChild(formHeading);
  topBar.appendChild(leftHead);

  const rightActions = el(doc, "nav", { class: "cms-form-item-actions", "aria-label": "Form builder actions" });
  const publicPreviewLink = el(doc, "a", { href: "#", target: "_blank", rel: "noopener", class: "cms-btn-secondary", hidden: "" }, "Open Public Form");
  const saveAllBtn = el(doc, "button", { type: "button", class: "cms-btn-primary" }, "Save Form & Fields");
  rightActions.append(publicPreviewLink, saveAllBtn);
  topBar.appendChild(rightActions);
  shell.appendChild(topBar);

  // 3-Pane Wix Studio Workbench
  const workbench = el(doc, "section", { class: "cms-studio-workbench", "aria-label": "Three-pane visual form builder" });
  const leftPalette = el(doc, "aside", { class: "cms-studio-palette cms-bento-card", "aria-label": "Field palette" });
  const centerCanvas = el(doc, "section", { class: "cms-studio-canvas cms-bento-card", "aria-label": "Live form preview canvas" });
  const rightInspector = el(doc, "aside", { class: "cms-studio-inspector cms-bento-card", "aria-label": "Contextual property inspector" });
  workbench.append(leftPalette, centerCanvas, rightInspector);
  shell.appendChild(workbench);
  root.appendChild(shell);

  function uniqueFieldKey(base) {
    const used = new Set(state.fields.map((f) => f.field_key));
    if (!used.has(base)) return base;
    let i = 2;
    while (used.has(`${base}_${i}`)) i += 1;
    return `${base}_${i}`;
  }

  function renderPalette() {
    clearEl(leftPalette);
    leftPalette.appendChild(el(doc, "h3", { class: "cms-card-title" }, "Field Palette"));
    leftPalette.appendChild(el(doc, "p", { class: "cms-muted" }, "Click a field type to append it to the live semantic form."));
    const list = el(doc, "ul", { class: "cms-palette-list" });
    for (const item of FIELD_PALETTE) {
      const li = el(doc, "li");
      const btn = el(doc, "button", { type: "button", class: "cms-palette-btn" });
      btn.appendChild(createCmsIcon("plus", { doc }));
      btn.appendChild(el(doc, "span", {}, item.label));
      btn.addEventListener("click", () => {
        state.fields.push({
          field_key: uniqueFieldKey(item.default_key),
          field_type: item.field_type,
          label: item.label,
          placeholder: item.placeholder || "",
          help_text: "",
          is_required: false,
          options: Array.isArray(item.options) ? [...item.options] : [],
          width_cols: 12,
        });
        state.selectedIdx = state.fields.length - 1;
        state.inspectorTab = "field";
        renderCanvas();
        renderInspector();
      });
      li.appendChild(btn);
      list.appendChild(li);
    }
    leftPalette.appendChild(list);
  }

  function renderCanvas() {
    clearEl(centerCanvas);
    if (!state.form) return;
    setSafeText(formHeading, `${state.form.title} — 3-Pane Studio`);
    if (state.form.status === "published") {
      publicPreviewLink.removeAttribute("hidden");
      publicPreviewLink.setAttribute("href", `/forms/${encodeURIComponent(state.form.slug)}`);
    } else {
      publicPreviewLink.setAttribute("hidden", "");
    }

    const previewHeader = el(doc, "header", { class: "cms-canvas-head" });
    previewHeader.appendChild(el(doc, "strong", {}, "Live Semantic <form> / <fieldset> Canvas"));
    previewHeader.appendChild(statusPill(doc, state.form.status));
    centerCanvas.appendChild(previewHeader);

    const previewForm = el(doc, "form", { class: "cms-public-form cms-preview-form" });
    previewForm.addEventListener("submit", (e) => e.preventDefault());
    const fset = el(doc, "fieldset", { class: "cms-form-fieldset" });
    fset.appendChild(el(doc, "legend", { class: "cms-form-legend" }, state.form.title));
    if (state.form.description) {
      fset.appendChild(el(doc, "p", { class: "cms-form-description" }, state.form.description));
    }

    if (state.fields.length === 0) {
      fset.appendChild(el(doc, "p", { class: "cms-muted" }, "No fields yet. Select a component from the left palette."));
    }

    state.fields.forEach((fld, idx) => {
      const isSelected = idx === state.selectedIdx;
      const card = el(doc, "article", { class: isSelected ? "cms-canvas-field is-selected" : "cms-canvas-field" });
      const bar = el(doc, "header", { class: "cms-canvas-field-bar" });
      const selBtn = el(doc, "button", { type: "button", class: "cms-canvas-field-select" }, `${fld.label} (${fld.field_type})`);
      selBtn.addEventListener("click", () => {
        state.selectedIdx = idx;
        state.inspectorTab = "field";
        renderCanvas();
        renderInspector();
      });
      bar.appendChild(selBtn);

      const tools = el(doc, "nav", { class: "cms-canvas-field-tools", "aria-label": `Reorder ${fld.label}` });
      const upBtn = el(doc, "button", { type: "button", class: "cms-icon-btn", "aria-label": `Move ${fld.label} up` });
      upBtn.appendChild(createCmsIcon("arrowUp", { doc }));
      upBtn.addEventListener("click", () => {
        if (idx <= 0) return;
        const [moved] = state.fields.splice(idx, 1);
        state.fields.splice(idx - 1, 0, moved);
        state.selectedIdx = idx - 1;
        renderCanvas();
      });
      const downBtn = el(doc, "button", { type: "button", class: "cms-icon-btn", "aria-label": `Move ${fld.label} down` });
      downBtn.appendChild(createCmsIcon("arrowDown", { doc }));
      downBtn.addEventListener("click", () => {
        if (idx >= state.fields.length - 1) return;
        const [moved] = state.fields.splice(idx, 1);
        state.fields.splice(idx + 1, 0, moved);
        state.selectedIdx = idx + 1;
        renderCanvas();
      });
      const delBtn = el(doc, "button", { type: "button", class: "cms-icon-btn", "aria-label": `Remove ${fld.label}` });
      delBtn.appendChild(createCmsIcon("trash", { doc }));
      delBtn.addEventListener("click", () => {
        state.fields.splice(idx, 1);
        state.selectedIdx = Math.min(state.selectedIdx, state.fields.length - 1);
        renderCanvas();
        renderInspector();
      });
      tools.append(upBtn, downBtn, delBtn);
      bar.appendChild(tools);
      card.appendChild(bar);

      const previewP = el(doc, "p", { class: fld.width_cols === 6 ? "cms-form-field cms-col-6" : "cms-form-field cms-col-12" });
      const previewInputId = `prev_${fld.field_key}`;
      if (fld.field_type === "checkbox") {
        const lbl = el(doc, "label", { for: previewInputId, class: "cms-checkbox-option" });
        lbl.appendChild(el(doc, "input", { type: "checkbox", id: previewInputId, disabled: "" }));
        lbl.appendChild(el(doc, "span", {}, fld.label));
        previewP.appendChild(lbl);
      } else {
        previewP.appendChild(el(doc, "label", { for: previewInputId, class: "cms-form-label" }, fld.is_required ? `${fld.label} *` : fld.label));
        if (fld.field_type === "textarea") {
          previewP.appendChild(el(doc, "textarea", { id: previewInputId, placeholder: fld.placeholder || "", disabled: "" }));
        } else if (fld.field_type === "select") {
          const sel = el(doc, "select", { id: previewInputId, disabled: "" });
          for (const opt of fld.options || []) sel.appendChild(el(doc, "option", {}, opt));
          previewP.appendChild(sel);
        } else {
          const itype = fld.field_type === "int64" ? "number" : (fld.field_type === "hidden" ? "text" : fld.field_type);
          previewP.appendChild(el(doc, "input", { id: previewInputId, type: itype, placeholder: fld.placeholder || "", disabled: "" }));
        }
      }
      if (fld.help_text) {
        previewP.appendChild(el(doc, "small", { class: "cms-form-help" }, fld.help_text));
      }
      card.appendChild(previewP);
      fset.appendChild(card);
    });

    fset.appendChild(el(doc, "p", { class: "cms-form-actions" }, state.form.submit_label || "Submit"));
    previewForm.appendChild(fset);
    centerCanvas.appendChild(previewForm);
  }

  function renderInspector() {
    clearEl(rightInspector);
    if (!state.form) return;

    const tabNav = el(doc, "nav", { class: "cms-filter-pills", "aria-label": "Inspector tabs" });
    const fldTab = el(doc, "button", { type: "button", class: state.inspectorTab === "field" ? "cms-filter-pill is-active" : "cms-filter-pill" }, "Field Properties");
    const cfgTab = el(doc, "button", { type: "button", class: state.inspectorTab === "settings" ? "cms-filter-pill is-active" : "cms-filter-pill" }, "Form & Webhooks");
    fldTab.addEventListener("click", () => {
      state.inspectorTab = "field";
      renderInspector();
    });
    cfgTab.addEventListener("click", () => {
      state.inspectorTab = "settings";
      renderInspector();
    });
    tabNav.append(fldTab, cfgTab);
    rightInspector.appendChild(tabNav);

    if (state.inspectorTab === "field") {
      const fld = state.fields[state.selectedIdx];
      if (!fld) {
        rightInspector.appendChild(el(doc, "p", { class: "cms-muted" }, "Select a field on the center canvas to edit its properties."));
        return;
      }
      const fset = el(doc, "fieldset", { class: "cms-inspector-fieldset" });
      fset.appendChild(el(doc, "legend", {}, `Field: ${fld.field_type}`));

      const lblIn = el(doc, "input", { id: "insp-label", type: "text", value: fld.label });
      lblIn.addEventListener("input", () => {
        fld.label = lblIn.value;
        renderCanvas();
      });
      const keyIn = el(doc, "input", { id: "insp-key", type: "text", value: fld.field_key });
      keyIn.addEventListener("input", () => {
        fld.field_key = keyIn.value.toLowerCase().replace(/[^a-z0-9_]/g, "");
      });
      const phIn = el(doc, "input", { id: "insp-ph", type: "text", value: fld.placeholder || "" });
      phIn.addEventListener("input", () => {
        fld.placeholder = phIn.value;
        renderCanvas();
      });
      const helpIn = el(doc, "input", { id: "insp-help", type: "text", value: fld.help_text || "" });
      helpIn.addEventListener("input", () => {
        fld.help_text = helpIn.value;
        renderCanvas();
      });
      const widthSel = el(doc, "select", { id: "insp-width" });
      widthSel.appendChild(el(doc, "option", { value: "12" }, "Full Width (12 cols)"));
      widthSel.appendChild(el(doc, "option", { value: "6" }, "Half Width (6 cols)"));
      widthSel.value = String(fld.width_cols || 12);
      widthSel.addEventListener("change", () => {
        fld.width_cols = Number.parseInt(widthSel.value, 10) === 6 ? 6 : 12;
        renderCanvas();
      });

      const reqChk = el(doc, "input", { id: "insp-req", type: "checkbox" });
      reqChk.checked = Boolean(fld.is_required);
      reqChk.addEventListener("change", () => {
        fld.is_required = reqChk.checked;
        renderCanvas();
      });
      const reqLbl = el(doc, "label", { for: "insp-req", class: "cms-checkbox-option" });
      reqLbl.appendChild(reqChk);
      reqLbl.appendChild(el(doc, "span", {}, "Required field"));

      fset.append(
        el(doc, "label", { for: "insp-label" }, "Label"),
        lblIn,
        el(doc, "label", { for: "insp-key" }, "Field Key"),
        keyIn,
        el(doc, "label", { for: "insp-ph" }, "Placeholder"),
        phIn,
        el(doc, "label", { for: "insp-help" }, "Help Text"),
        helpIn,
        el(doc, "label", { for: "insp-width" }, "Column Width"),
        widthSel,
        reqLbl
      );

      if (fld.field_type === "select" || fld.field_type === "radio") {
        const optIn = el(doc, "textarea", { id: "insp-opts" });
        optIn.value = (fld.options || []).join("\n");
        optIn.addEventListener("input", () => {
          fld.options = optIn.value.split("\n").map((s) => s.trim()).filter(Boolean);
          renderCanvas();
        });
        fset.append(el(doc, "label", { for: "insp-opts" }, "Options (one per line)"), optIn);
      }
      rightInspector.appendChild(fset);
      return;
    }

    const fsetCfg = el(doc, "fieldset", { class: "cms-inspector-fieldset" });
    fsetCfg.appendChild(el(doc, "legend", {}, "Form, Spam & Webhook Settings"));
    const fTitle = el(doc, "input", { id: "cfg-title", type: "text", value: state.form.title });
    fTitle.addEventListener("input", () => {
      state.form.title = fTitle.value;
      renderCanvas();
    });
    const fSlug = el(doc, "input", { id: "cfg-slug", type: "text", value: state.form.slug });
    fSlug.addEventListener("input", () => {
      state.form.slug = fSlug.value.toLowerCase();
    });
    const fStatus = el(doc, "select", { id: "cfg-status" });
    for (const st of ["draft", "published", "archived"]) {
      fStatus.appendChild(el(doc, "option", { value: st }, st));
    }
    fStatus.value = state.form.status;
    fStatus.addEventListener("change", () => {
      state.form.status = fStatus.value;
      renderCanvas();
    });
    const fRate = el(doc, "input", { id: "cfg-rate", type: "number", value: String(state.form.rate_limit_per_min || 10) });
    fRate.addEventListener("input", () => {
      state.form.rate_limit_per_min = Number.parseInt(fRate.value, 10) || 10;
    });
    const fDwell = el(doc, "input", { id: "cfg-dwell", type: "number", value: String(state.form.min_submit_ms ?? 1200) });
    fDwell.addEventListener("input", () => {
      state.form.min_submit_ms = Number.parseInt(fDwell.value, 10) || 0;
    });
    const fWhUrl = el(doc, "input", { id: "cfg-wh-url", type: "url", value: state.form.webhook_url || "", placeholder: "https://hooks.example.com/forms" });
    fWhUrl.addEventListener("input", () => {
      state.form.webhook_url = fWhUrl.value;
    });
    const fWhSec = el(doc, "input", { id: "cfg-wh-sec", type: "password", placeholder: state.form.has_webhook_secret ? "•••••••• (leave blank to keep)" : "Enter webhook signing secret" });
    fWhSec.addEventListener("input", () => {
      state.form.webhook_secret = fWhSec.value;
    });
    const fWhChk = el(doc, "input", { id: "cfg-wh-en", type: "checkbox" });
    fWhChk.checked = Boolean(state.form.webhook_enabled);
    fWhChk.addEventListener("change", () => {
      state.form.webhook_enabled = fWhChk.checked;
    });
    const fWhLbl = el(doc, "label", { for: "cfg-wh-en", class: "cms-checkbox-option" });
    fWhLbl.appendChild(fWhChk);
    fWhLbl.appendChild(el(doc, "span", {}, "Enable signed webhook (3x auto-retry)"));

    fsetCfg.append(
      el(doc, "label", { for: "cfg-title" }, "Title"),
      fTitle,
      el(doc, "label", { for: "cfg-slug" }, "Slug"),
      fSlug,
      el(doc, "label", { for: "cfg-status" }, "Status"),
      fStatus,
      el(doc, "label", { for: "cfg-rate" }, "Rate Limit (per min)"),
      fRate,
      el(doc, "label", { for: "cfg-dwell" }, "Min Dwell Time (ms)"),
      fDwell,
      el(doc, "label", { for: "cfg-wh-url" }, "Webhook URL (GRAB-E402 HTTPS)"),
      fWhUrl,
      el(doc, "label", { for: "cfg-wh-sec" }, "Webhook Signing Secret"),
      fWhSec,
      fWhLbl
    );
    rightInspector.appendChild(fsetCfg);
  }

  saveAllBtn.addEventListener("click", async () => {
    if (!state.form) return;
    try {
      const formPayload = {
        title: state.form.title,
        slug: state.form.slug,
        description: state.form.description || "",
        status: state.form.status,
        submit_label: state.form.submit_label || "Submit",
        success_message: state.form.success_message || "Thank you for your submission.",
        rate_limit_per_min: Number.parseInt(String(state.form.rate_limit_per_min || 10), 10),
        min_submit_ms: Number.parseInt(String(state.form.min_submit_ms ?? 1200), 10),
        webhook_url: state.form.webhook_url || "",
        webhook_enabled: Boolean(state.form.webhook_enabled),
      };
      if (state.form.webhook_secret) {
        formPayload.webhook_secret = state.form.webhook_secret;
      }
      await api.put(`/api/admin/forms/${encodeURIComponent(state.form.id)}`, formPayload);
      const savedFields = await api.put(`/api/admin/forms/${encodeURIComponent(state.form.id)}/fields`, { fields: state.fields });
      state.form = savedFields.form;
      state.fields = Array.isArray(savedFields?.form?.fields) ? savedFields.form.fields : [];
      showMsg("Form settings and fields saved.");
      renderCanvas();
      renderInspector();
    } catch (err) {
      showMsg(err?.message || "Save failed.", true);
    }
  });

  async function loadForm() {
    try {
      const res = await api.get(`/api/admin/forms/${encodeURIComponent(formId)}`);
      state.form = res.form;
      state.fields = Array.isArray(res?.form?.fields) ? res.form.fields : [];
      if (state.fields.length > 0) state.selectedIdx = 0;
      renderPalette();
      renderCanvas();
      renderInspector();
    } catch (err) {
      showMsg(err?.message || "Failed to load form.", true);
    }
  }

  loadForm();
  return { dispose() {} };
}
