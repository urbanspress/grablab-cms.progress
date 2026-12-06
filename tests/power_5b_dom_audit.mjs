/**
 * What this file does: Verifies Milestone 5B 009 PostgreSQL TEXT/BIGINT + .down.sql parity, pure Grex JS DOM hygiene (divCount === 0, innerHTMLWriteCount === 0, zero inline style=""), Shopify Polaris Editorial Queue, <dialog> Review & Diff Drawer with Escape focus restoration and keyboard tab navigation, semantic <del>/<ins> diffs, ADR-027c nav contract, and Light/Dark WCAG AA contrast.
 * What happens if deleted: DOM audits stop validating Milestone 5B (v1.9.0) Editorial UI and schema invariants.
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
          if (n.tagName.toLowerCase() === sel.toLowerCase()) out.push(n);
          for (const c of n.children || []) walk(c);
        };
        walk(node);
        return out;
      },
    };
    return node;
  }

  return {
    createElement: (tag) => makeNode(tag, null),
    createElementNS: (ns, tag) => makeNode(tag, ns),
    getElementById: (id) => byId.get(id) || null,
    get activeElement() {
      return activeEl;
    },
    getMetrics: () => ({ divCount, innerHTMLWriteCount, inlineStyleCount }),
  };
}

function hexToRgb(hex) {
  const clean = hex.replace("#", "").trim();
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function relLum([r, g, b]) {
  const f = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

function contrastRatio(fgHex, bgHex) {
  const l1 = relLum(hexToRgb(fgHex));
  const l2 = relLum(hexToRgb(bgHex));
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function parseTokensFromBlock(css, selector) {
  const start = css.indexOf(selector);
  assert.ok(start >= 0, `Missing CSS block ${selector}`);
  const openBrace = css.indexOf("{", start);
  const closeBrace = css.indexOf("}", openBrace);
  const block = css.slice(openBrace + 1, closeBrace);
  const out = {};
  for (const m of block.matchAll(/(--[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/g)) {
    out[m[1]] = m[2];
  }
  return out;
}

test("009 PostgreSQL 18 migration uses TEXT + BIGINT (zero VARCHAR in v9) and paired .down.sql", () => {
  const upPg = fs.readFileSync(path.join(ROOT, "migrations", "009_power_editorial_postgres.grab"), "utf8");
  const downPg = fs.readFileSync(path.join(ROOT, "migrations", "009_power_editorial_postgres.down.sql"), "utf8");
  const v9Idx = upPg.indexOf("grablab_v19_power_editorial_postgres");
  assert.ok(v9Idx > 0, "Missing v9 PostgreSQL migration block");
  assert.equal(/VARCHAR/i.test(upPg.slice(v9Idx)), false, "v9 PostgreSQL schema must contain zero VARCHAR(n)");
  for (const tbl of ["cms_editorial_reviews", "cms_entry_schedules", "cms_entry_revisions"]) {
    assert.ok(upPg.slice(v9Idx).includes(tbl), `Missing ${tbl} in 009 Postgres`);
    assert.ok(downPg.includes(`DROP TABLE IF EXISTS ${tbl}`), `Missing ${tbl} rollback in 009 .down.sql`);
  }
});

test("src/app.grab preserves main DB <= 127 statements and exposes Milestone 5B routes before catch-all", () => {
  const appGrab = fs.readFileSync(path.join(ROOT, "src", "app.grab"), "utf8");
  const mainPrepares = (appGrab.match(/data\.prepare using db,/g) || []).length;
  assert.ok(mainPrepares <= 127, `main db prepared statements exceeded 127: ${mainPrepares}`);
  const edPageIdx = appGrab.indexOf('route "GET" "/admin/editorial"');
  const adminCatchIdx = appGrab.indexOf('route "GET" "/admin/{rest}"');
  assert.ok(edPageIdx > 0 && edPageIdx < adminCatchIdx, "/admin/editorial must precede /admin/{rest}");

  const qApiIdx = appGrab.indexOf('route "GET" "/api/admin/editorial/queue"');
  const diffApiIdx = appGrab.indexOf('route "GET" "/api/admin/entries/{id}/revisions/diff"');
  const apiCatchIdx = appGrab.indexOf('route "GET" "/api/{rest}"');
  assert.ok(qApiIdx > 0 && diffApiIdx > 0 && diffApiIdx < apiCatchIdx, "5B APIs must precede /api/{rest}");
});

test("Milestone 5B Editorial UI renders zero-div, zero-innerHTML, zero-style, keyboard-accessible Drawer & semantic <ins>/<del> diff", async () => {
  const doc = makeMockDom();
  globalThis.document = doc;

  const { mountEditorial } = await import("../public/admin/editorial.js");
  const { buildNavModel } = await import("../public/admin/nav.js");

  const edSrc = fs.readFileSync(path.join(ROOT, "public", "admin", "editorial.js"), "utf8");
  assert.equal(/\beval\s*\(|new\s+Function\s*\(/.test(edSrc), false, "eval/new Function forbidden");
  assert.equal(/innerHTML\s*=/.test(edSrc), false, "innerHTML forbidden");

  const editorNav = buildNavModel("editor");
  const authorNav = buildNavModel("author");
  const viewerNav = buildNavModel("viewer");
  assert.ok(editorNav.more.some((i) => i.href === "/admin/editorial" && i.text === "Editorial"), "Editor must see Editorial link");
  assert.ok(authorNav.more.some((i) => i.href === "/admin/editorial" && i.text === "Editorial"), "Author must see Editorial link");
  assert.equal(viewerNav.primary.length, 1, "Viewer must only see Profile");
  assert.equal(viewerNav.more.length, 0, "Viewer must see zero More links");

  const fakeEntries = [
    {
      id: 10,
      id_str: "10",
      content_type_slug: "post",
      content_type_label: "Post",
      slug: "launch-update",
      full_path: "/blog/launch-update",
      title: "Launch Update",
      status: "in_review",
      open_comments: 1,
      open_comments_str: "1",
      latest_revision_num: 2,
      latest_revision_num_str: "2",
    },
    {
      id: 11,
      id_str: "11",
      content_type_slug: "post",
      content_type_label: "Post",
      slug: "draft-notes",
      full_path: "/blog/draft-notes",
      title: "Draft Notes",
      status: "draft",
      open_comments: 0,
      open_comments_str: "0",
      latest_revision_num: 1,
      latest_revision_num_str: "1",
    },
  ];

  const fakeApi = {
    async get(url) {
      if (url === "/api/admin/editorial/queue") {
        return {
          ok: true,
          kpis: { in_review: 1, in_review_str: "1", approved: 0, approved_str: "0", scheduled: 1, scheduled_str: "1", published: 0, published_str: "0" },
          entries: fakeEntries,
          schedules: [
            { id: "sched_1", entry_id: 10, entry_id_str: "10", action: "publish", scheduled_for_ms: 1765000000000, status: "pending", fence_token: 1, fence_token_str: "1" },
          ],
        };
      }
      if (url.endsWith("/reviews")) {
        return {
          ok: true,
          reviews: [
            { id: "erev_1", from_status: "draft", to_status: "in_review", decision: "submitted", field_anchor: "body", comment_text: "Ready for editorial review", is_resolved: false, created_at_ms: 1764990000000 },
          ],
        };
      }
      if (url.endsWith("/revisions")) {
        return {
          ok: true,
          revisions: [
            { id: "rev_2", revision_num: 2, revision_num_str: "2", title: "Launch Update v2", status: "in_review", content_sha256: "b".repeat(64), change_summary: "Updated intro", created_at_ms: 1764990000000 },
            { id: "rev_1", revision_num: 1, revision_num_str: "1", title: "Launch Update v1", status: "draft", content_sha256: "a".repeat(64), change_summary: "Initial draft", created_at_ms: 1764980000000 },
          ],
        };
      }
      if (url.includes("/revisions/diff")) {
        return {
          ok: true,
          from_revision: 1,
          from_revision_str: "1",
          to_revision: 2,
          to_revision_str: "2",
          added_lines: 1,
          added_lines_str: "1",
          deleted_lines: 1,
          deleted_lines_str: "1",
          unchanged_lines: 1,
          unchanged_lines_str: "1",
          fields: [
            {
              field: "body_html",
              label: "Body Content",
              changed: true,
              hunks: [
                { op: "eq", line_a: 1, line_a_str: "1", line_b: 1, line_b_str: "1", text: "<p>Intro</p>" },
                { op: "del", line_a: 2, line_a_str: "2", line_b: 0, line_b_str: "0", text: "<p>Old paragraph</p>" },
                { op: "add", line_a: 0, line_a_str: "0", line_b: 2, line_b_str: "2", text: "<p>New paragraph</p>" },
              ],
            },
          ],
        };
      }
      return { ok: true };
    },
    async post() {
      return { ok: true };
    },
    async patch() {
      return { ok: true };
    },
    async delete() {
      return { ok: true };
    },
  };

  // Author role: must NOT render Approve / Publish / Restore / Run Due Schedules
  const authorRoot = doc.createElement("section");
  mountEditorial(authorRoot, fakeApi, "author", { doc });
  await new Promise((r) => setTimeout(r, 25));
  const authorButtons = authorRoot.querySelectorAll("button").map((b) => b.textContent);
  assert.equal(authorButtons.includes("Approve"), false, "Author must not see Approve button");
  assert.equal(authorButtons.includes("Publish Now"), false, "Author must not see Publish Now button");
  assert.equal(authorButtons.includes("Run Due Schedules"), false, "Author must not see Run Due Schedules");
  assert.equal(authorButtons.includes("Submit for Review"), true, "Author must see Submit for Review on draft");

  // Editor role: open drawer, switch tabs via ArrowRight, verify <del>/<ins>, restore focus on Escape
  const editorRoot = doc.createElement("section");
  mountEditorial(editorRoot, fakeApi, "editor", { doc });
  await new Promise((r) => setTimeout(r, 25));

  const reviewBtn = editorRoot.querySelectorAll("button").find((b) => b.textContent.includes("Review & Diffs"));
  assert.ok(reviewBtn, "Expected Review & Diffs button");
  reviewBtn.click();
  await new Promise((r) => setTimeout(r, 25));

  const dlg = editorRoot.querySelectorAll("dialog")[0];
  assert.equal(dlg.open, true, "Editorial slide-over drawer must open");
  assert.equal(dlg.querySelectorAll("del").length >= 1, true, "Expected semantic <del> element in side-by-side diff");
  assert.equal(dlg.querySelectorAll("ins").length >= 1, true, "Expected semantic <ins> element in side-by-side diff");

  const threadTab = dlg.querySelector("#ed-tab-thread");
  const diffTab = dlg.querySelector("#ed-tab-diff");
  threadTab.dispatchEvent({ type: "keydown", key: "ArrowRight", preventDefault() {} });
  assert.equal(diffTab.getAttribute("aria-selected"), "true", "ArrowRight must activate Revisions & Side-by-Side Diff tab");

  dlg.dispatchEvent({ type: "keydown", key: "Escape", preventDefault() {} });
  assert.equal(dlg.open, false, "Escape must close editorial drawer");
  assert.equal(doc.activeElement, reviewBtn, "Escape must restore focus to triggering Review & Diffs button");

  const metrics = doc.getMetrics();
  assert.equal(metrics.divCount, 0, "Zero <div> allowed in Milestone 5B UI");
  assert.equal(metrics.innerHTMLWriteCount, 0, "Zero innerHTML writes allowed");
  assert.equal(metrics.inlineStyleCount, 0, "Zero inline style attributes allowed");
});

test("Milestone 5B Light & Dark WCAG AA (>= 4.5:1) Contrast Verification", () => {
  const css = fs.readFileSync(path.join(ROOT, "public", "admin", "admin-ui.css"), "utf8");
  const darkTokens = parseTokensFromBlock(css, ':root[data-cms-theme="dark"]');
  const lightTokens = parseTokensFromBlock(css, ':root[data-cms-theme="light"]');

  const pairs = [
    ["--ui-ink", "--ui-surface"],
    ["--ui-pill-published-ink", "--ui-pill-published-bg"],
    ["--ui-pill-approved-ink", "--ui-pill-approved-bg"],
    ["--ui-pill-review-ink", "--ui-pill-review-bg"],
    ["--ui-pill-scheduled-ink", "--ui-pill-scheduled-bg"],
    ["--ui-pill-draft-ink", "--ui-pill-draft-bg"],
    ["--ui-diff-del-ink", "--ui-diff-del-bg"],
    ["--ui-diff-add-ink", "--ui-diff-add-bg"],
  ];

  for (const [themeName, tokens] of [["dark", darkTokens], ["light", lightTokens]]) {
    for (const [fg, bg] of pairs) {
      assert.ok(tokens[fg] && tokens[bg], `Missing ${fg} or ${bg} in ${themeName} theme`);
      const ratio = contrastRatio(tokens[fg], tokens[bg]);
      assert.ok(ratio >= 4.5, `${themeName} ${fg} on ${bg} contrast ${ratio.toFixed(2)} < 4.5:1`);
    }
  }
});
