/**
 * What this file does: Verifies Milestone 5E 012 PostgreSQL TEXT/BIGINT + .down.sql parity, src/app.grab main DB <= 127 statement budget & route order, ADR-027c nav contract, pure Grex JS 3-Pane SEO Studio & Safe Updater DOM hygiene (divCount === 0, innerHTMLWriteCount === 0, zero inline style=""), Desktop/Mobile SERP preview keyboard toggle, <dialog> Escape focus restoration, and Light/Dark WCAG AA contrast.
 * What happens if deleted: `node --test tests/*.test.js` and DOM audits stop validating Milestone 5E (v1.12.0) UI and schema invariants.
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

test("012 PostgreSQL 18 migration uses TEXT + BIGINT (zero VARCHAR in v12) and paired .down.sql", () => {
  const upPg = fs.readFileSync(path.join(ROOT, "migrations", "012_power_i18n_seo_postgres.grab"), "utf8");
  const downPg = fs.readFileSync(path.join(ROOT, "migrations", "012_power_i18n_seo_postgres.down.sql"), "utf8");
  const v12Idx = upPg.indexOf("grablab_v112_power_i18n_seo_postgres");
  assert.ok(v12Idx > 0, "Missing v12 PostgreSQL migration block");
  assert.equal(/VARCHAR/i.test(upPg.slice(v12Idx)), false, "v12 PostgreSQL schema must contain zero VARCHAR(n)");
  for (const tbl of ["cms_locales", "cms_entry_localizations", "cms_seo_templates", "cms_system_updates"]) {
    assert.ok(upPg.slice(v12Idx).includes(tbl), `Missing ${tbl} in 012 Postgres`);
    assert.ok(downPg.includes(`DROP TABLE IF EXISTS ${tbl}`), `Missing ${tbl} rollback in 012 .down.sql`);
  }
});

test("src/app.grab preserves main DB <= 127 statements and exposes Milestone 5E routes before catch-all", () => {
  const appGrab = fs.readFileSync(path.join(ROOT, "src", "app.grab"), "utf8");
  const mainPrepares = (appGrab.match(/data\.prepare using db,/g) || []).length;
  assert.ok(mainPrepares <= 127, `main db prepared statements exceeded 127: ${mainPrepares}`);

  const locIdx = appGrab.indexOf('route "GET" "/api/admin/locales"');
  const updIdx = appGrab.indexOf('route "POST" "/api/admin/updates/{id}/rollback"');
  const apiCatchIdx = appGrab.indexOf('route "GET" "/api/{rest}"');
  assert.ok(locIdx > 0 && updIdx > 0 && updIdx < apiCatchIdx, "5E API routes must precede /api/{rest}");
});

test("ADR-027c nav contract keeps SEO & Locales for admin/editor, Updates for admin only, and hides from viewer", async () => {
  const doc = makeMockDom();
  globalThis.document = doc;
  const { buildNavModel } = await import("../public/admin/nav.js");

  const adminNav = buildNavModel("admin");
  assert.ok(adminNav.more.some((i) => i.href === "/admin/seo" && !i.icon));
  assert.ok(adminNav.more.some((i) => i.href === "/admin/updates" && !i.icon));

  const editorNav = buildNavModel("editor");
  assert.ok(editorNav.more.some((i) => i.href === "/admin/seo" && !i.icon));
  assert.equal(editorNav.more.some((i) => i.href === "/admin/updates"), false, "Updates must be admin-only");

  const viewerNav = buildNavModel("viewer");
  assert.deepEqual(viewerNav.primary, [{ href: "/admin/profile", text: "Profile" }]);
  assert.equal(viewerNav.more.length, 0);
});

test("Milestone 5E 3-Pane Wix Studio SEO Workbench renders zero-div, zero-innerHTML, zero-style, Desktop/Mobile SERP toggle, and Escape focus restore", async () => {
  const doc = makeMockDom();
  globalThis.document = doc;

  const { mountSEOStudio } = await import("../public/admin/seo.js");
  const seoSrc = fs.readFileSync(path.join(ROOT, "public", "admin", "seo.js"), "utf8");
  assert.equal(/\beval\s*\(|new\s+Function\s*\(/.test(seoSrc), false, "eval/new Function forbidden");
  assert.equal(/innerHTML\s*=/.test(seoSrc), false, "innerHTML forbidden");

  const fakeApi = {
    async get(url) {
      if (url === "/api/admin/locales") {
        return {
          ok: true,
          locales: [
            { code: "en", label: "English", native_label: "English", url_prefix: "", is_default: true, is_rtl: false, is_active: true },
            { code: "es", label: "Spanish", native_label: "Espanol", url_prefix: "es", is_default: false, is_rtl: false, is_active: true },
          ],
        };
      }
      if (url === "/api/admin/seo/templates") {
        return {
          ok: true,
          templates: [{ content_type_slug: "page", title_template: "{{title}} | {{site_name}}", description_template: "{{excerpt}}", default_schema_type: "Article" }],
          canonical_origin: "https://example.com",
          robots_txt: "User-agent: *\nDisallow: /admin/\nSitemap: https://example.com/sitemap.xml\n",
          sitemap_url_count_str: "2",
          sitemap_page_count_str: "1",
          entries: [{ id: 2, title: "About GrabLab", slug: "about", full_path: "/about", content_type_slug: "page", status: "published", meta_title: "About", meta_description: "About GrabLab CMS", body_html: "<p>Hello</p>" }],
        };
      }
      if (url.includes("/localizations")) {
        return {
          ok: true,
          localizations: [
            { id: "eloc_1", entry_id: 2, locale_code: "es", slug: "acerca", full_path: "/es/acerca", title: "Acerca de GrabLab", meta_title: "Acerca de GrabLab", meta_description: "Sobre GrabLab CMS", body_html: "<p>Hola</p>", robots_directive: "index,follow", schema_type: "Article", translation_status: "published" },
          ],
        };
      }
      return { ok: true };
    },
    async post() {
      return {
        ok: true,
        preview: {
          evaluated_title: "Acerca de GrabLab",
          evaluated_description: "Sobre GrabLab CMS",
          breadcrumb_url: "https://example.com › es › acerca",
          json_ld: '{"@context":"https://schema.org","@type":"Article"}',
          warnings: [],
        },
      };
    },
    async put() {
      return { ok: true, json_ld_preview: '{"@context":"https://schema.org","@type":"Article"}' };
    },
  };

  const root = doc.createElement("section");
  mountSEOStudio(root, fakeApi, "admin", { doc });
  await new Promise((r) => setTimeout(r, 30));

  assert.ok(root.querySelector(".cms-studio-palette"), "Left pane required");
  assert.ok(root.querySelector(".cms-studio-canvas"), "Center pane required");
  assert.ok(root.querySelector(".cms-studio-inspector"), "Right inspector pane required");
  assert.ok(root.querySelector(".cms-serp-preview"), "Google Search Snippet Preview Card required");
  assert.ok(root.querySelector(".cms-i18n-source-col"), "Read-only source column required");
  assert.ok(root.querySelector(".cms-i18n-target-col"), "Target translation column required");

  // Keyboard ArrowRight switches Desktop -> Mobile SERP preview
  const deskBtn = root.querySelector("#cms-serp-desktop-btn");
  deskBtn.dispatchEvent({ type: "keydown", key: "ArrowRight", preventDefault() {} });
  assert.equal(root.querySelector("#cms-serp-preview-card").getAttribute("data-serp-mode"), "mobile");

  // Add Language <dialog> opens and Escape restores focus
  const addBtn = root.querySelector("#cms-add-locale-btn");
  addBtn.click();
  const dlg = root.querySelector("#cms-locale-drawer");
  assert.equal(dlg.open, true);
  dlg.dispatchEvent({ type: "keydown", key: "Escape", preventDefault() {} });
  assert.equal(dlg.open, false);
  assert.equal(doc.activeElement, addBtn, "Escape must restore focus to Add Language button");

  const metrics = doc.getMetrics();
  assert.equal(metrics.divCount, 0, "Zero <div> allowed in SEO Studio");
  assert.equal(metrics.innerHTMLWriteCount, 0, "Zero innerHTML writes allowed");
  assert.equal(metrics.inlineStyleCount, 0, "Zero inline style attributes allowed");
});

test("Milestone 5E Safe Updater UI renders zero-div, zero-innerHTML, zero-style, and snapshot <dialog> Escape focus restore", async () => {
  const doc = makeMockDom();
  globalThis.document = doc;

  const { mountSystemUpdater } = await import("../public/admin/updates.js");
  const updSrc = fs.readFileSync(path.join(ROOT, "public", "admin", "updates.js"), "utf8");
  assert.equal(/\beval\s*\(|new\s+Function\s*\(/.test(updSrc), false, "eval/new Function forbidden");
  assert.equal(/innerHTML\s*=/.test(updSrc), false, "innerHTML forbidden");

  const fakeApi = {
    async get() {
      return {
        ok: true,
        current_version: "v1.12.0",
        source_repo: "urbanspress/grablab-cms.stable",
        updates: [
          {
            id: "upd_1",
            release_tag: "v1.12.1",
            status: "applied",
            expected_sha256: "a".repeat(64),
            verified_sha256: "a".repeat(64),
            snapshot_id: "snap_1",
            snapshot_sha256: "b".repeat(64),
            snapshot_manifest_json: '{"schema_version":"12"}',
            down_sql_paths_json: '["migrations/012_power_i18n_seo.down.sql"]',
            applied_at_ms: 1733500000000,
            updated_at_ms: 1733500000000,
          },
        ],
      };
    },
    async post() {
      return { ok: true };
    },
  };

  // Non-admin gets alert denial
  const edRoot = doc.createElement("section");
  mountSystemUpdater(edRoot, fakeApi, "editor", { doc });
  assert.ok(edRoot.querySelector(".cms-alert-error"));

  const root = doc.createElement("section");
  mountSystemUpdater(root, fakeApi, "admin", { doc });
  await new Promise((r) => setTimeout(r, 25));

  const inspBtn = root.querySelector(".cms-inspect-snap-btn");
  assert.ok(inspBtn, "Expected Inspect Snapshot button");
  inspBtn.click();
  const dlg = root.querySelector("#cms-snapshot-drawer");
  assert.equal(dlg.open, true);
  dlg.dispatchEvent({ type: "keydown", key: "Escape", preventDefault() {} });
  assert.equal(dlg.open, false);
  assert.equal(doc.activeElement, inspBtn, "Escape must restore focus to Inspect Snapshot button");

  const metrics = doc.getMetrics();
  assert.equal(metrics.divCount, 0, "Zero <div> allowed in Safe Updater UI");
  assert.equal(metrics.innerHTMLWriteCount, 0, "Zero innerHTML writes allowed");
  assert.equal(metrics.inlineStyleCount, 0, "Zero inline style attributes allowed");
});

test("Milestone 5E Light & Dark WCAG AA (>= 4.5:1) Contrast Verification", () => {
  const css = fs.readFileSync(path.join(ROOT, "public", "admin", "admin-ui.css"), "utf8");
  const darkTokens = parseTokensFromBlock(css, ':root[data-cms-theme="dark"]');
  const lightTokens = parseTokensFromBlock(css, ':root[data-cms-theme="light"]');

  const pairs = [
    ["--ui-ink", "--ui-surface"],
    ["--ui-ink", "--ui-surface-2"],
    ["--ui-accent", "--ui-surface-2"],
    ["--ui-muted", "--ui-surface-2"],
    ["--ui-btn-ink", "--ui-btn-bg"],
    ["--ui-pill-published-ink", "--ui-pill-published-bg"],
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
