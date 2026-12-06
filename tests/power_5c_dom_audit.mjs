/**
 * What this file does: Verifies Milestone 5C 010 PostgreSQL TEXT/BIGINT + .down.sql parity, src/app.grab statement budget & route order, pure Grex JS Media Vault DOM hygiene (divCount === 0, innerHTMLWriteCount === 0, zero inline style=""), <figure>/<svg> focal-point crosshair keyboard/pointer navigation, <dialog> Escape focus restoration, and Light/Dark WCAG AA contrast.
 * What happens if deleted: DOM audits stop validating Milestone 5C (v1.10.0) Media Vault UI and schema invariants.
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
          fn({ type: "click", target: node, clientX: 75, clientY: 25, preventDefault() {}, stopPropagation() {} });
        }
      },
      getBoundingClientRect() {
        return { left: 0, top: 0, width: 100, height: 100 };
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

test("010 PostgreSQL 18 migration uses TEXT + BIGINT (zero VARCHAR in v10) and paired .down.sql", () => {
  const upPg = fs.readFileSync(path.join(ROOT, "migrations", "010_power_media_postgres.grab"), "utf8");
  const downPg = fs.readFileSync(path.join(ROOT, "migrations", "010_power_media_postgres.down.sql"), "utf8");
  const v10Idx = upPg.indexOf("grablab_v110_power_media_postgres");
  assert.ok(v10Idx > 0, "Missing v10 PostgreSQL migration block");
  assert.equal(/VARCHAR/i.test(upPg.slice(v10Idx)), false, "v10 PostgreSQL schema must contain zero VARCHAR(n)");
  for (const tbl of ["cms_media_folders", "cms_media_asset_meta", "cms_media_variants", "cms_download_tokens"]) {
    assert.ok(upPg.slice(v10Idx).includes(tbl), `Missing ${tbl} in 010 Postgres`);
    assert.ok(downPg.includes(`DROP TABLE IF EXISTS ${tbl}`), `Missing ${tbl} rollback in 010 .down.sql`);
  }
});

test("src/app.grab preserves main DB <= 127 statements and exposes Milestone 5C routes before catch-all", () => {
  const appGrab = fs.readFileSync(path.join(ROOT, "src", "app.grab"), "utf8");
  const mainPrepares = (appGrab.match(/data\.prepare using db,/g) || []).length;
  assert.ok(mainPrepares <= 127, `main db prepared statements exceeded 127: ${mainPrepares}`);

  const foldersIdx = appGrab.indexOf('route "GET" "/api/admin/media/folders"');
  const tokensIdx = appGrab.indexOf('route "POST" "/api/admin/media/{id}/download-tokens"');
  const dlIdx = appGrab.indexOf('route "GET" "/downloads/{token}"');
  const apiCatchIdx = appGrab.indexOf('route "GET" "/api/{rest}"');
  assert.ok(foldersIdx > 0 && tokensIdx > 0 && dlIdx > 0 && dlIdx < apiCatchIdx, "5C routes must precede /api/{rest}");
});

test("Milestone 5C Media Vault UI renders zero-div, zero-innerHTML, zero-style, SVG focal crosshair, and Escape focus restoration", async () => {
  const doc = makeMockDom();
  globalThis.document = doc;

  const { mountMediaVault } = await import("../public/admin/media.js");
  const mediaSrc = fs.readFileSync(path.join(ROOT, "public", "admin", "media.js"), "utf8");
  assert.equal(/\beval\s*\(|new\s+Function\s*\(/.test(mediaSrc), false, "eval/new Function forbidden");
  assert.equal(/innerHTML\s*=/.test(mediaSrc), false, "innerHTML forbidden");

  const fakeAssets = [
    {
      id: 42,
      id_str: "42",
      filename: "cover.png",
      original_name: "cover.png",
      url: "/media/42/cover.png",
      mime_type: "image/png",
      byte_size: 4096,
      byte_size_str: "4096",
      width: 1600,
      height: 900,
      alt_text: "Book cover illustration",
      is_decorative: false,
      caption: "",
      folder_id: "mfld_1",
      focal_x_bps: 5000,
      focal_x_bps_str: "5000",
      focal_y_bps: 5000,
      focal_y_bps_str: "5000",
      storage_backend: "local",
      remote_object_key: "",
      wcag_ok: true,
      wcag_status: "ok",
      savings_bytes: 3900,
      variants: [
        { variant_key: "thumb_320", format: "webp", width: 320, height: 320, byte_size: 32, focal_x_bps: 5000, focal_y_bps: 5000, sha256_hex: "a".repeat(64), url: "/media/42/variant/thumb_320" },
        { variant_key: "hero_1600", format: "webp", width: 1600, height: 900, byte_size: 32, focal_x_bps: 5000, focal_y_bps: 5000, sha256_hex: "b".repeat(64), url: "/media/42/variant/hero_1600" },
      ],
    },
  ];

  const fakeApi = {
    async get(url) {
      if (url === "/api/admin/media/folders") {
        return { ok: true, folders: [{ id: "mfld_1", parent_id: null, slug: "book-covers", name: "Book Covers", sort_order: 0 }] };
      }
      if (url.startsWith("/api/admin/media/42/download-tokens")) {
        return {
          ok: true,
          tokens: [
            { id: "dtok_1", media_id: 42, label: "VIP Link", max_downloads: 5, remaining_downloads: 4, expires_at_ms: Date.now() + 3600000, is_revoked: false },
          ],
        };
      }
      if (url.startsWith("/api/admin/media")) {
        return {
          ok: true,
          kpis: { total_assets: 1, total_assets_str: "1", total_variants: 2, total_variants_str: "2", wcag_missing_count: 0, wcag_missing_count_str: "0", active_tokens: 1, active_tokens_str: "1", total_savings_bytes: 3900 },
          media: fakeAssets,
          total: 1,
        };
      }
      return { ok: true };
    },
    async post() {
      return { ok: true, download_url: "/downloads/test_tok_123" };
    },
    async patch() {
      return { ok: true, media: fakeAssets[0] };
    },
    async delete() {
      return { ok: true };
    },
  };

  const editorRoot = doc.createElement("section");
  mountMediaVault(editorRoot, fakeApi, "editor", { doc });
  await new Promise((r) => setTimeout(r, 25));

  const inspectBtn = editorRoot.querySelectorAll("button").find((b) => b.textContent.includes("Inspect & Vault"));
  assert.ok(inspectBtn, "Expected Inspect & Vault button");
  inspectBtn.click();
  await new Promise((r) => setTimeout(r, 25));

  const dlg = editorRoot.querySelector("#cms-media-inspector-drawer");
  assert.equal(dlg.open, true, "Media inspector drawer must open");

  // Verify <figure>/<svg> focal-point crosshair responds to pointer click AND Arrow keys via setAttribute
  const stage = dlg.querySelector("#cms-focal-stage");
  assert.ok(stage, "Expected interactive focal-point <figure>");
  stage.click();
  const readout = dlg.querySelector("#cms-focal-readout");
  assert.ok(readout.textContent.includes("7500 bps × 2500 bps"), `Expected click update to 7500x2500 bps, got ${readout.textContent}`);

  stage.dispatchEvent({ type: "keydown", key: "ArrowRight", preventDefault() {} });
  assert.ok(readout.textContent.includes("7600 bps × 2500 bps"), `Expected ArrowRight +100 bps, got ${readout.textContent}`);

  // Switch drawer tabs via ArrowRight
  const focalTab = dlg.querySelector("#media-tab-focal");
  const varTab = dlg.querySelector("#media-tab-variants");
  focalTab.dispatchEvent({ type: "keydown", key: "ArrowRight", preventDefault() {} });
  assert.equal(varTab.getAttribute("aria-selected"), "true", "ArrowRight must switch to WebP Variants tab");

  // Escape closes drawer and restores focus to triggering button
  dlg.dispatchEvent({ type: "keydown", key: "Escape", preventDefault() {} });
  assert.equal(dlg.open, false, "Escape must close media inspector drawer");
  assert.equal(doc.activeElement, inspectBtn, "Escape must restore focus to triggering Inspect & Vault button");

  // Author role: must not see New Folder button
  const authorRoot = doc.createElement("section");
  mountMediaVault(authorRoot, fakeApi, "author", { doc });
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(authorRoot.querySelectorAll("button").some((b) => b.textContent.includes("New Folder")), false, "Author must not see New Folder");

  const metrics = doc.getMetrics();
  assert.equal(metrics.divCount, 0, "Zero <div> allowed in Milestone 5C UI");
  assert.equal(metrics.innerHTMLWriteCount, 0, "Zero innerHTML writes allowed");
  assert.equal(metrics.inlineStyleCount, 0, "Zero inline style attributes allowed");
});

test("Milestone 5C Light & Dark WCAG AA (>= 4.5:1) Contrast Verification", () => {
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
