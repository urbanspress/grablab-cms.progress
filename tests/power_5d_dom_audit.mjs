/**
 * What this file does: Verifies Milestone 5D 011 PostgreSQL TEXT/BIGINT + .down.sql parity, src/app.grab statement budget & route order, ADR-027c nav contract, pure Grex JS 3-Pane Menu Studio & Polaris Redirect/404 UI DOM hygiene (divCount === 0, innerHTMLWriteCount === 0, zero inline style=""), keyboard reordering, <dialog> Escape focus restoration, and Light/Dark WCAG AA contrast.
 * What happens if deleted: `node --test tests/*.test.js` and DOM audits stop validating Milestone 5D (v1.11.0) UI and schema invariants.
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
        if (tagLower === "select" && !node.value && ch.tagName === "OPTION") {
          node.value = ch.value;
        }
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
          if (sel.startsWith(".") && String(n.getAttribute("class") || "").split(/\s+/).includes(sel.slice(1))) out.push(n);
          else if (n.tagName.toLowerCase() === sel.toLowerCase()) out.push(n);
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
  return [parseInt(clean.slice(0, 2), 16), parseInt(clean.slice(2, 4), 16), parseInt(clean.slice(4, 6), 16)];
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

test("011 PostgreSQL 18 migration uses TEXT + BIGINT (zero VARCHAR in v11) and paired .down.sql", () => {
  const upPg = fs.readFileSync(path.join(ROOT, "migrations", "011_power_navigation_postgres.grab"), "utf8");
  const downPg = fs.readFileSync(path.join(ROOT, "migrations", "011_power_navigation_postgres.down.sql"), "utf8");
  const v11Idx = upPg.indexOf("grablab_v111_power_navigation_postgres");
  assert.ok(v11Idx > 0, "Missing v11 PostgreSQL migration block");
  assert.equal(/VARCHAR/i.test(upPg.slice(v11Idx)), false, "v11 PostgreSQL schema must contain zero VARCHAR(n)");
  for (const tbl of ["cms_menus", "cms_menu_items", "cms_redirects", "cms_not_found_logs"]) {
    assert.ok(upPg.slice(v11Idx).includes(tbl), `Missing ${tbl} in 011 Postgres`);
    assert.ok(downPg.includes(`DROP TABLE IF EXISTS ${tbl}`), `Missing ${tbl} rollback in 011 .down.sql`);
  }
});

test("src/app.grab preserves main DB <= 127 statements and exposes Milestone 5D routes before catch-all", () => {
  const appGrab = fs.readFileSync(path.join(ROOT, "src", "app.grab"), "utf8");
  const mainPrepares = (appGrab.match(/data\.prepare using db,/g) || []).length;
  assert.ok(mainPrepares <= 127, `main db prepared statements exceeded 127: ${mainPrepares}`);

  const redirIdx = appGrab.indexOf('route "GET" "/api/admin/redirects"');
  const nfIdx = appGrab.indexOf('route "POST" "/api/admin/not-found-logs/{id}/resolve"');
  const apiCatchIdx = appGrab.indexOf('route "GET" "/api/{rest}"');
  assert.ok(redirIdx > 0 && nfIdx > 0 && nfIdx < apiCatchIdx, "5D routes must precede /api/{rest}");
});

test("ADR-027c nav contract keeps Redirects text-only in More for admin/editor and hides from viewer", async () => {
  const doc = makeMockDom();
  globalThis.document = doc;
  const { buildNavModel } = await import("../public/admin/nav.js");

  const editorNav = buildNavModel("editor");
  assert.ok(editorNav.primary.some((i) => i.href === "/admin/menus" && !i.icon));
  assert.ok(editorNav.more.some((i) => i.href === "/admin/redirects" && !i.icon));
  const viewerNav = buildNavModel("viewer");
  assert.deepEqual(viewerNav.primary, [{ href: "/admin/profile", text: "Profile" }]);
  assert.equal(viewerNav.more.length, 0);
});

test("Milestone 5D 3-Pane Wix Studio Menu Builder renders zero-div, zero-innerHTML, zero-style, keyboard reorder, and Escape focus restore", async () => {
  const doc = makeMockDom();
  globalThis.document = doc;

  const { mountMenuStudio } = await import("../public/admin/menus.js");
  const menuSrc = fs.readFileSync(path.join(ROOT, "public", "admin", "menus.js"), "utf8");
  assert.equal(/\beval\s*\(|new\s+Function\s*\(/.test(menuSrc), false, "eval/new Function forbidden");
  assert.equal(/innerHTML\s*=/.test(menuSrc), false, "innerHTML forbidden");

  let savedItems = null;
  const fakeApi = {
    async get(url) {
      if (url === "/api/admin/menus") {
        return {
          ok: true,
          menus: [
            {
              id: "cmenu_main",
              slug: "main-power",
              name: "Main Power Nav",
              location: "primary",
              items: [
                {
                  id: "cmitem_1",
                  label: "Home",
                  link_type: "custom",
                  target_url: "/",
                  open_in_new_tab: false,
                  visibility_rules: { mode: "all", rules: [] },
                  children: [],
                },
                {
                  id: "cmitem_2",
                  label: "Member Portal",
                  link_type: "custom",
                  target_url: "/portal",
                  open_in_new_tab: false,
                  visibility_rules: { mode: "all", rules: [{ subject: "auth.is_authenticated", op: "eq", value: true }] },
                  children: [],
                },
              ],
            },
          ],
          sources: {
            pages: [{ entry_id: 2, title: "About", full_path: "/about" }],
            posts: [],
            taxonomies: [{ name: "Guides", target_url: "/category/guides" }],
            forms: [{ title: "Contact", target_url: "/forms/contact" }],
          },
        };
      }
      return { ok: true };
    },
    async put(_url, body) {
      savedItems = body?.items || null;
      return { ok: true, items: [] };
    },
    async post() {
      return { ok: true, menu: { id: "cmenu_2" } };
    },
  };

  const root = doc.createElement("section");
  mountMenuStudio(root, fakeApi, "editor", { doc });
  await new Promise((r) => setTimeout(r, 25));

  // Verify 3-pane workbench structure + live semantic <nav> preview
  assert.ok(root.querySelector(".cms-studio-palette"), "Left palette pane required");
  assert.ok(root.querySelector(".cms-studio-canvas"), "Center canvas pane required");
  assert.ok(root.querySelector(".cms-studio-inspector"), "Right inspector pane required");
  assert.ok(root.querySelector(".cms-nav-preview"), "Live semantic <nav> preview required");

  // Keyboard indent Member Portal (index 1) under Home via Alt+ArrowRight
  const treeItems = root.querySelectorAll(".cms-menu-tree-item");
  assert.equal(treeItems.length, 2);
  treeItems[1].dispatchEvent({ type: "keydown", altKey: true, key: "ArrowRight", preventDefault() {} });
  const indented = root.querySelectorAll(".cms-menu-tree-item")[1];
  assert.ok(indented.getAttribute("class").includes("cms-menu-depth-1"), "Alt+ArrowRight must indent item to depth 1");

  // Save Menu -> verifies nested parent_key sent
  root.querySelector("#cms-save-menu-btn").click();
  await new Promise((r) => setTimeout(r, 25));
  assert.ok(Array.isArray(savedItems) && savedItems[1].parent_key === savedItems[0].client_id, "Saved hierarchy must bind child to parent");

  // New Menu <dialog> opens and Escape restores focus
  const newBtn = root.querySelector("#cms-new-menu-btn");
  newBtn.click();
  const dlg = root.querySelector("#cms-new-menu-drawer");
  assert.equal(dlg.open, true);
  dlg.dispatchEvent({ type: "keydown", key: "Escape", preventDefault() {} });
  assert.equal(dlg.open, false);
  assert.equal(doc.activeElement, newBtn, "Escape must restore focus to New Menu button");

  const metrics = doc.getMetrics();
  assert.equal(metrics.divCount, 0, "Zero <div> allowed in Menu Studio");
  assert.equal(metrics.innerHTMLWriteCount, 0, "Zero innerHTML writes allowed");
  assert.equal(metrics.inlineStyleCount, 0, "Zero inline style attributes allowed");
});

test("Milestone 5D Redirects & 404 Monitor UI renders zero-div, zero-innerHTML, zero-style, tab switching, and <dialog> resolve drawer", async () => {
  const doc = makeMockDom();
  globalThis.document = doc;

  const { mountRedirects } = await import("../public/admin/redirects.js");
  const redirSrc = fs.readFileSync(path.join(ROOT, "public", "admin", "redirects.js"), "utf8");
  assert.equal(/\beval\s*\(|new\s+Function\s*\(/.test(redirSrc), false, "eval/new Function forbidden");
  assert.equal(/innerHTML\s*=/.test(redirSrc), false, "innerHTML forbidden");

  let resolvedPayload = null;
  const fakeApi = {
    async get(url) {
      if (url === "/api/admin/redirects") {
        return {
          ok: true,
          kpis: { total_redirects_str: "1", active_redirects_str: "1", total_hits_str: "14", unresolved_404_count_str: "1", auto_slug_redirects_str: "1" },
          redirects: [{ id: "credir_1", source_path: "/old", target_path: "/new", status_code: 301, status_code_str: "301", is_active: true, hit_count: 14, hit_count_str: "14", last_hit_at_ms: 1733500000000 }],
          slug_history: [{ id: 1, old_path: "/v1-post", target_path: "/v2-post", created_at: "2026-12-06T00:00:00Z" }],
        };
      }
      if (url.startsWith("/api/admin/not-found-logs")) {
        return {
          ok: true,
          not_found_logs: [{ id: "cnf_1", request_path: "/broken-link", hit_count: 9, hit_count_str: "9", last_referrer: "https://example.org/", resolved_redirect_id: null, last_seen_at_ms: 1733500000000 }],
        };
      }
      return { ok: true };
    },
    async post(url, body) {
      if (url.includes("/resolve")) resolvedPayload = body;
      return { ok: true };
    },
    async patch() {
      return { ok: true };
    },
    async delete() {
      return { ok: true };
    },
  };

  const root = doc.createElement("section");
  mountRedirects(root, fakeApi, "editor", { doc });
  await new Promise((r) => setTimeout(r, 25));

  // ArrowRight switches from Redirects tab to 404 Hit Monitor tab
  const tabRedir = root.querySelector("#tab-redirects");
  const tab404 = root.querySelector("#tab-404-monitor");
  tabRedir.dispatchEvent({ type: "keydown", key: "ArrowRight", preventDefault() {} });
  assert.equal(tab404.getAttribute("aria-selected"), "true", "ArrowRight must select 404 Hit Monitor tab");

  // Click Create Redirect on 404 row -> <dialog> opens with pre-filled source path, Escape restores focus
  const resolveBtn = root.querySelector(".cms-create-redirect-404-btn");
  assert.ok(resolveBtn, "Expected 1-click Create Redirect button on 404 row");
  resolveBtn.click();
  const dlg = root.querySelector("#cms-redirect-resolve-drawer");
  assert.equal(dlg.open, true, "Slide-over Create Redirect drawer must open");
  assert.equal(root.querySelector("#cms-resolve-source").value, "/broken-link");

  root.querySelector("#cms-resolve-target").value = "/fixed-destination";
  root.querySelector("#cms-resolve-404-form").dispatchEvent({ type: "submit", preventDefault() {} });
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(resolvedPayload?.target_path, "/fixed-destination");

  // Re-open and test Escape focus restoration
  resolveBtn.click();
  assert.equal(dlg.open, true);
  dlg.dispatchEvent({ type: "keydown", key: "Escape", preventDefault() {} });
  assert.equal(dlg.open, false);
  assert.equal(doc.activeElement, resolveBtn, "Escape must restore focus to triggering Create Redirect button");

  const metrics = doc.getMetrics();
  assert.equal(metrics.divCount, 0, "Zero <div> allowed in Redirects UI");
  assert.equal(metrics.innerHTMLWriteCount, 0, "Zero innerHTML writes allowed");
  assert.equal(metrics.inlineStyleCount, 0, "Zero inline style attributes allowed");
});

test("Milestone 5D Light & Dark WCAG AA (>= 4.5:1) Contrast Verification", () => {
  const css = fs.readFileSync(path.join(ROOT, "public", "admin", "admin-ui.css"), "utf8");
  const darkTokens = parseTokensFromBlock(css, ':root[data-cms-theme="dark"]');
  const lightTokens = parseTokensFromBlock(css, ':root[data-cms-theme="light"]');

  const pairs = [
    ["--ui-ink", "--ui-surface"],
    ["--ui-ink", "--ui-surface-2"],
    ["--ui-btn-ink", "--ui-btn-bg"],
    ["--ui-pill-published-ink", "--ui-pill-published-bg"],
    ["--ui-pill-approved-ink", "--ui-pill-approved-bg"],
    ["--ui-pill-review-ink", "--ui-pill-review-bg"],
    ["--ui-pill-scheduled-ink", "--ui-pill-scheduled-bg"],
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
