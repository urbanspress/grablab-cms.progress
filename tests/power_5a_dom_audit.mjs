/**
 * What this file does: Verifies Milestone 5A 008 PostgreSQL TEXT/BIGINT + .down.sql parity, pure Grex JS DOM hygiene (divCount === 0, innerHTMLWriteCount === 0, zero inline style=""), 3-Pane Wix Studio Builder, Polaris Submissions Inbox + <dialog> Escape focus restoration, ADR-027c nav contract, and Light/Dark WCAG AA contrast.
 * What happens if deleted: `node --test tests/*.test.js` and DOM audits stop validating Milestone 5A (v1.8.0) UI and schema invariants.
 */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();

function makeMockDom() {
  let divCount = 0;
  let innerHTMLWriteCount = 0;
  let inlineStyleCount = 0;
  let activeEl = null;
  const byId = new Map();

  function makeNode(tag, ns = null) {
    const tagLower = String(tag).toLowerCase();
    if (tagLower === "div") divCount += 1;
    const attrs = new Map();
    const children = [];
    const listeners = new Map();
    let textVal = "";

    const node = {
      tagName: tagLower.toUpperCase(),
      namespaceURI: ns,
      nodeType: 1,
      hidden: false,
      disabled: false,
      checked: false,
      open: false,
      value: "",
      dataset: {},
      children,
      childNodes: children,
      parentNode: null,
      classList: {
        add: (...names) => {
          const cur = new Set(String(attrs.get("class") || "").split(/\s+/).filter(Boolean));
          for (const n of names) cur.add(n);
          attrs.set("class", Array.from(cur).join(" "));
        },
        remove: (...names) => {
          const cur = new Set(String(attrs.get("class") || "").split(/\s+/).filter(Boolean));
          for (const n of names) cur.delete(n);
          attrs.set("class", Array.from(cur).join(" "));
        },
        toggle: (name, force) => {
          const cur = new Set(String(attrs.get("class") || "").split(/\s+/).filter(Boolean));
          const shouldAdd = force !== undefined ? Boolean(force) : !cur.has(name);
          if (shouldAdd) cur.add(name);
          else cur.delete(name);
          attrs.set("class", Array.from(cur).join(" "));
          return shouldAdd;
        },
        contains: (name) => String(attrs.get("class") || "").split(/\s+/).includes(name),
      },
      get firstChild() {
        return children[0] || null;
      },
      get textContent() {
        if (textVal) return textVal;
        return children.map((c) => c.textContent || "").join("");
      },
      set textContent(v) {
        textVal = String(v);
        children.length = 0;
      },
      get innerHTML() {
        return "";
      },
      set innerHTML(_v) {
        innerHTMLWriteCount += 1;
        throw new Error("innerHTML writes are strictly forbidden");
      },
      setAttribute(k, v) {
        if (String(k).toLowerCase() === "style") {
          inlineStyleCount += 1;
          throw new Error('Inline style="" attributes are strictly forbidden');
        }
        attrs.set(k, String(v));
        if (k === "id") byId.set(String(v), node);
        if (k === "hidden") node.hidden = true;
        if (k === "disabled") node.disabled = true;
        if (k === "value") node.value = String(v);
        if (k === "checked") node.checked = true;
        if (k === "open") node.open = true;
      },
      getAttribute(k) {
        return attrs.has(k) ? attrs.get(k) : null;
      },
      hasAttribute(k) {
        return attrs.has(k);
      },
      removeAttribute(k) {
        attrs.delete(k);
        if (k === "hidden") node.hidden = false;
        if (k === "disabled") node.disabled = false;
        if (k === "open") node.open = false;
      },
      append(...nodes) {
        for (const ch of nodes) node.appendChild(ch);
      },
      appendChild(ch) {
        ch.parentNode = node;
        children.push(ch);
        return ch;
      },
      removeChild(ch) {
        const i = children.indexOf(ch);
        if (i >= 0) {
          children.splice(i, 1);
          ch.parentNode = null;
        }
        return ch;
      },
      addEventListener(ev, fn) {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(fn);
      },
      dispatchEvent(ev) {
        for (const fn of listeners.get(ev.type) || []) fn(ev);
      },
      click() {
        for (const fn of listeners.get("click") || []) {
          fn({ type: "click", target: node, preventDefault() {}, stopPropagation() {} });
        }
      },
      focus() {
        activeEl = node;
      },
      showModal() {
        node.open = true;
      },
      close() {
        node.open = false;
      },
      querySelector(sel) {
        const walk = (n) => {
          if (!n || n.nodeType !== 1) return null;
          if (sel.startsWith("#") && n.getAttribute("id") === sel.slice(1)) return n;
          if (sel.startsWith(".") && String(n.getAttribute("class") || "").split(/\s+/).includes(sel.slice(1))) return n;
          for (const c of n.children || []) {
            const hit = walk(c);
            if (hit) return hit;
          }
          return null;
        };
        return walk(node);
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          if (!n || n.nodeType !== 1) return;
          if (sel === "*") out.push(n);
          else if (sel.startsWith(".") && String(n.getAttribute("class") || "").split(/\s+/).includes(sel.slice(1))) out.push(n);
          else if (n.tagName === sel.toUpperCase()) out.push(n);
          for (const c of n.children || []) walk(c);
        };
        for (const c of children) walk(c);
        return out;
      },
    };
    return node;
  }

  const doc = {
    createElement: (t) => makeNode(t, null),
    createElementNS: (ns, t) => makeNode(t, ns),
    createTextNode: (t) => ({ nodeType: 3, textContent: String(t), children: [] }),
    createComment: (t) => ({ nodeType: 8, textContent: String(t), children: [] }),
    getElementById: (id) => byId.get(id) || null,
    get activeElement() {
      return activeEl;
    },
    getMetrics: () => ({ divCount, innerHTMLWriteCount, inlineStyleCount }),
  };

  return doc;
}

function hexToRgb(hex) {
  const clean = hex.replace("#", "").trim();
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
  const num = Number.parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function relLuminance([r, g, b]) {
  const f = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

function contrastRatio(fgHex, bgHex) {
  const l1 = relLuminance(hexToRgb(fgHex));
  const l2 = relLuminance(hexToRgb(bgHex));
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function parseTokensFromBlock(css, selector) {
  const idx = css.indexOf(selector);
  assert.ok(idx >= 0, `Missing CSS block ${selector}`);
  const open = css.indexOf("{", idx);
  const close = css.indexOf("}", open);
  const body = css.slice(open + 1, close);
  const out = {};
  for (const m of body.matchAll(/--([a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    out[`--${m[1]}`] = m[2].trim();
  }
  return out;
}

test("Milestone 5A 008 Postgres TEXT/BIGINT schema and .down.sql parity", () => {
  const upPg = fs.readFileSync(path.join(ROOT, "migrations", "008_power_forms_postgres.grab"), "utf8");
  const downPg = fs.readFileSync(path.join(ROOT, "migrations", "008_power_forms_postgres.down.sql"), "utf8");
  const v8Idx = upPg.indexOf("grablab_v18_power_forms_postgres");
  assert.ok(v8Idx > 0, "008 postgres migration missing version 8 block");
  assert.equal(/VARCHAR/i.test(upPg.slice(v8Idx)), false, "008 postgres v8 block must use TEXT, zero VARCHAR(n)");
  for (const tbl of ["cms_forms", "cms_form_fields", "cms_form_submissions"]) {
    assert.ok(upPg.slice(v8Idx).includes(tbl), `Missing ${tbl} in 008 postgres migration`);
    assert.ok(downPg.includes(`DROP TABLE IF EXISTS ${tbl}`), `Missing DROP TABLE IF EXISTS ${tbl} in 008 .down.sql`);
  }
});

test("Milestone 5A Polaris Inbox, <dialog> Escape Focus Restore, and 3-Pane Wix Studio Builder Hygiene", async () => {
  const doc = makeMockDom();
  globalThis.document = doc;
  const { mountForms, mountFormBuilder } = await import("../public/admin/forms.js");
  const { buildNavModel } = await import("../public/admin/nav.js");

  const formsSrc = fs.readFileSync(path.join(ROOT, "public", "admin", "forms.js"), "utf8");
  assert.equal(/\beval\s*\(|new\s+Function\s*\(/.test(formsSrc), false, "forms.js must contain zero eval/Function");
  assert.equal(/innerHTML\s*=/.test(formsSrc), false, "forms.js must contain zero innerHTML assignments");

  // Nav ADR-027c check
  const adminNav = buildNavModel("admin");
  const viewerNav = buildNavModel("viewer");
  assert.ok(adminNav.more.some((item) => item.href === "/admin/forms" && item.text === "Forms"));
  assert.equal(viewerNav.primary.length, 1);
  assert.equal(viewerNav.more.length, 0);
  for (const item of [...adminNav.primary, ...adminNav.more]) {
    if (item.text === "Posts" || item.text === "Pages") {
      assert.ok(item.icon, `${item.text} keeps approved WP icon`);
    } else {
      assert.equal(item.icon, undefined, `Non-Posts/Pages nav item ${item.text} must have zero icon`);
    }
  }

  const fakeForm = {
    id: "frm_1",
    slug: "contact",
    title: "Contact Us",
    description: "Send us a message.",
    status: "published",
    submit_label: "Send",
    rate_limit_per_min: 10,
    min_submit_ms: 1200,
    webhook_url: "https://hooks.example.com/forms",
    webhook_enabled: true,
    has_webhook_secret: true,
    public_url: "/forms/contact",
    submission_count: 1,
    submission_count_str: "1",
    unread_count: 1,
    unread_count_str: "1",
    delivered_count: 1,
    delivered_count_str: "1",
    spam_count: 0,
    spam_count_str: "0",
    fields: [
      { id: "ff_1", field_key: "full_name", field_type: "text", label: "Name", is_required: true, width_cols: 6, options: [] },
      { id: "ff_2", field_key: "seats", field_type: "int64", label: "Seats", is_required: true, width_cols: 6, options: [] },
    ],
  };

  const fakeApi = {
    async get(url) {
      if (url === "/api/admin/forms") return { ok: true, schema_ready: true, forms: [fakeForm] };
      if (url.includes("/submissions")) {
        return {
          ok: true,
          form: fakeForm,
          submissions: [
            {
              id: "sub_1",
              form_id: "frm_1",
              status: "unread",
              payload: { full_name: "Ada", seats: "5" },
              payload_sha256: "a".repeat(64),
              webhook_status: "delivered",
              webhook_http_code: 200,
              webhook_http_code_str: "200",
              webhook_attempts: 3,
              webhook_attempts_str: "3",
              webhook_last_error: "",
              created_at_ms: 1700000000000,
            },
          ],
        };
      }
      return { ok: true, form: fakeForm };
    },
    async post() {
      return { ok: true };
    },
    async put() {
      return { ok: true, form: fakeForm };
    },
    async patch() {
      return { ok: true };
    },
    async delete() {
      return { ok: true };
    },
  };

  const inboxRoot = doc.createElement("section");
  mountForms(inboxRoot, fakeApi, "admin", { doc });
  await new Promise((r) => setTimeout(r, 20));

  const inspectBtn = inboxRoot.querySelectorAll("button").find((b) => b.textContent === "Inspect");
  assert.ok(inspectBtn, "Expected Inspect button in Polaris Submissions Inbox");
  inspectBtn.click();
  const dialogs = inboxRoot.querySelectorAll("dialog");
  const subDialog = dialogs[1];
  assert.equal(subDialog.open, true, "Submission slide-over drawer must open");
  subDialog.dispatchEvent({ type: "cancel", preventDefault() {} });
  assert.equal(subDialog.open, false, "Escape cancel must close slide-over drawer");
  assert.equal(doc.activeElement, inspectBtn, "Escape cancel must restore focus to triggering Inspect button");

  const builderRoot = doc.createElement("section");
  mountFormBuilder(builderRoot, fakeApi, "admin", "frm_1", { doc });
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(builderRoot.querySelector(".cms-studio-palette"), "Missing 3-pane left palette");
  assert.ok(builderRoot.querySelector(".cms-studio-canvas"), "Missing 3-pane center canvas");
  assert.ok(builderRoot.querySelector(".cms-studio-inspector"), "Missing 3-pane right inspector");
  assert.equal(builderRoot.querySelectorAll("form").length >= 1, true);
  assert.equal(builderRoot.querySelectorAll("fieldset").length >= 1, true);

  const metrics = doc.getMetrics();
  assert.equal(metrics.divCount, 0, "Zero <div> allowed in Milestone 5A UI");
  assert.equal(metrics.innerHTMLWriteCount, 0, "Zero innerHTML writes allowed");
  assert.equal(metrics.inlineStyleCount, 0, "Zero inline style attributes allowed");
});

test("Milestone 5A Light & Dark WCAG AA (>= 4.5:1) Contrast Verification", () => {
  const css = fs.readFileSync(path.join(ROOT, "public", "admin", "admin-ui.css"), "utf8");
  const darkTokens = parseTokensFromBlock(css, ':root[data-cms-theme="dark"]');
  const lightTokens = parseTokensFromBlock(css, ':root[data-cms-theme="light"]');

  const pairs = [
    ["--ui-ink", "--ui-surface"],
    ["--ui-pill-published-ink", "--ui-pill-published-bg"],
    ["--ui-pill-review-ink", "--ui-pill-review-bg"],
    ["--ui-pill-scheduled-ink", "--ui-pill-scheduled-bg"],
    ["--ui-pill-draft-ink", "--ui-pill-draft-bg"],
    ["--ui-pill-failed-ink", "--ui-pill-failed-bg"],
  ];

  for (const [themeName, tokens] of [["dark", darkTokens], ["light", lightTokens]]) {
    for (const [fg, bg] of pairs) {
      assert.ok(tokens[fg] && tokens[bg], `Missing ${fg} or ${bg} in ${themeName} theme`);
      const ratio = contrastRatio(tokens[fg], tokens[bg]);
      assert.ok(ratio >= 4.5, `${themeName} ${fg} on ${bg} contrast ${ratio.toFixed(2)} < 4.5:1`);
    }
  }
});
