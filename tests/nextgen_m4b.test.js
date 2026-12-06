/**
 * What this file does: Verifies Milestone 4B schema contracts (007 PostgreSQL TEXT/BIGINT + .down.sql), pure Grex JS DOM hygiene (divCount === 0, innerHTMLWriteCount === 0, zero inline style=""), createElementNS SVG radial health meter, 6-pillar progress bars, Preview & Fix drawer, and grex_site_memory UI.
 * What happens if deleted: `node --test tests/*.test.js` will stop validating Milestone 4B UI and schema contracts.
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
      value: "",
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
      insertBefore(ch, ref) {
        ch.parentNode = node;
        const i = children.indexOf(ref);
        if (i >= 0) children.splice(i, 0, ch);
        else children.push(ch);
        return ch;
      },
      addEventListener(ev, fn) {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(fn);
      },
      removeEventListener(ev, fn) {
        const arr = listeners.get(ev) || [];
        const idx = arr.indexOf(fn);
        if (idx >= 0) arr.splice(idx, 1);
      },
      dispatchEvent(ev) {
        for (const fn of listeners.get(ev.type) || []) fn(ev);
      },
      click() {
        for (const fn of listeners.get("click") || []) {
          fn({ type: "click", target: node, preventDefault() {}, stopPropagation() {} });
        }
      },
      focus() {},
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
          else if (sel === "div" && n.tagName === "DIV") out.push(n);
          else if (sel === "svg" && n.tagName === "SVG") out.push(n);
          else if (sel === "progress.cms-pillar-progress" && n.tagName === "PROGRESS" && n.classList.contains("cms-pillar-progress")) {
            out.push(n);
          }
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
      return null;
    },
    getMetrics: () => ({ divCount, innerHTMLWriteCount, inlineStyleCount }),
  };

  return { doc, makeNode, byId };
}

test("007 PostgreSQL 18 migration uses TEXT + BIGINT (zero VARCHAR in v7) and paired .down.sql", () => {
  const upPg = fs.readFileSync(path.join(ROOT, "migrations", "007_nextgen_health_memory_postgres.grab"), "utf8");
  const downPg = fs.readFileSync(path.join(ROOT, "migrations", "007_nextgen_health_memory_postgres.down.sql"), "utf8");

  const v7Start = upPg.indexOf("grablab_v17_nextgen_health_memory_postgres");
  assert.ok(v7Start > 0, "Expected v7 migration block");
  const v7Slice = upPg.slice(v7Start);
  assert.equal(/VARCHAR/i.test(v7Slice), false, "v7 PostgreSQL schema must use TEXT columns (zero VARCHAR)");
  assert.equal(/\b(FLOAT|REAL|DOUBLE PRECISION|MONEY)\b/i.test(v7Slice), false);

  for (const tbl of ["grex_audit_runs", "site_health_findings", "admin_notifications", "grex_site_memory", "grex_fix_snapshots"]) {
    assert.ok(v7Slice.includes(`CREATE TABLE IF NOT EXISTS ${tbl}`), `Missing ${tbl} in 007 Postgres migration`);
    assert.ok(downPg.includes(`DROP TABLE IF EXISTS ${tbl}`), `Missing DROP TABLE ${tbl} in 007 .down.sql`);
  }
});

test("src/app.grab registers /admin/messages and all Milestone 4B API routes before catch-all routes", () => {
  const appGrab = fs.readFileSync(path.join(ROOT, "src", "app.grab"), "utf8");
  const adminCatchAll = appGrab.indexOf('route "GET" "/admin/{rest}"');
  const apiCatchAll = appGrab.indexOf('route "GET" "/api/{rest}"');
  assert.ok(adminCatchAll > 0 && apiCatchAll > 0);

  const msgPageIdx = appGrab.indexOf('route "GET" "/admin/messages"');
  assert.ok(msgPageIdx > 0 && msgPageIdx < adminCatchAll, "/admin/messages must precede /admin/{rest}");

  const requiredApiRoutes = [
    'route "GET" "/api/admin/notifications"',
    'route "POST" "/api/admin/notifications/{id}/read"',
    'route "GET" "/api/admin/health/latest"',
    'route "GET" "/api/admin/health/history"',
    'route "POST" "/api/grex/audits/run"',
    'route "POST" "/api/grex/audits/run-scheduled"',
    'route "GET" "/api/grex/audits/latest"',
    'route "GET" "/api/grex/audits/history"',
    'route "POST" "/api/grex/audits/findings/{finding_id}/preview-fix"',
    'route "POST" "/api/grex/health/findings/{finding_id}/preview-fix"',
    'route "POST" "/api/grex/audits/findings/{finding_id}/apply-fix"',
    'route "POST" "/api/grex/build/apply"',
    'route "POST" "/api/grex/snapshots/{snapshot_id}/restore"',
    'route "GET" "/api/grex/memory"',
    'route "POST" "/api/grex/memory"',
    'route "POST" "/api/grex/memory/sync"',
    'route "POST" "/api/grex/memory/{memory_id}/pin"',
    'route "PATCH" "/api/grex/memory/{memory_id}"',
    'route "DELETE" "/api/grex/memory/{memory_id}"',
  ];
  for (const r of requiredApiRoutes) {
    const idx = appGrab.indexOf(r);
    assert.ok(idx > 0 && idx < apiCatchAll, `Missing or misordered route ${r}`);
  }
});

test("Static JS hygiene across icons.js, messages.js, nav.js, and admin.js", () => {
  for (const rel of ["public/admin/icons.js", "public/admin/messages.js", "public/admin/nav.js", "public/admin/admin.js"]) {
    const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.equal(/\.innerHTML\s*=/.test(src), false, `${rel} must not write innerHTML`);
    assert.equal(/\beval\s*\(|new\s+Function\s*\(/.test(src), false, `${rel} must not use eval`);
    assert.equal(/createElement\(\s*["']div["']\s*\)/.test(src), false, `${rel} must not create <div>`);
    assert.equal(/type:\s*["']number["']/.test(src), false, `${rel} must not use type="number"`);
  }
});

test("Milestone 4B Messages & Site Health UI renders zero-div, setAttribute SVG ring, 6 pillars, Preview & Fix, and Brand Memory", async () => {
  const { doc, makeNode } = makeMockDom();
  globalThis.document = doc;

  const { createHealthRing, updateHealthRing } = await import("../public/admin/icons.js");
  const { mountMessages, syncNotificationsBell } = await import("../public/admin/messages.js");

  const ring = createHealthRing({ doc, score: 85, id: "test-ring" });
  assert.equal(ring.getAttribute("role"), "progressbar");
  assert.equal(ring.getAttribute("aria-valuenow"), "85");
  const fillBefore = ring.querySelector(".cms-health-ring-fill").getAttribute("stroke-dashoffset");
  updateHealthRing(ring, 95);
  assert.equal(ring.getAttribute("aria-valuenow"), "95");
  const fillAfter = ring.querySelector(".cms-health-ring-fill").getAttribute("stroke-dashoffset");
  assert.notEqual(fillBefore, fillAfter);

  const notifBtn = makeNode("button");
  notifBtn.setAttribute("id", "cms-notif-btn");
  notifBtn.appendChild(doc.createElementNS("http://www.w3.org/2000/svg", "svg"));
  const notifDrop = makeNode("ul");
  notifDrop.setAttribute("id", "cms-notif-dropdown");

  const sampleAudit = {
    audit_id: "aud_1",
    total_score: 85,
    grade: "B",
    delta_score: 10,
    trigger_kind: "scheduled",
    worker_id: "cms-worker-1",
    pillar_scores: [
      { key: "semantic_html", label: "1. HTML5 Semantic Purity", score: 20, max_score: 20 },
      { key: "accessibility", label: "2. WCAG AA/AAA Accessibility", score: 15, max_score: 20 },
      { key: "database_money", label: "3. DB & Exact Money Integrity", score: 15, max_score: 15 },
      { key: "security", label: "4. Security Posture", score: 15, max_score: 15 },
      { key: "asset_speed", label: "5. Core Web Vitals & Asset Hygiene", score: 15, max_score: 15 },
      { key: "seo_brand", label: "6. SEO & Brand Completeness", score: 5, max_score: 15 },
    ],
    findings: [
      {
        finding_id: "fnd_1",
        pillar: "seo_brand",
        severity: "warning",
        target_ref: "site_settings:seo_schema_enabled",
        plain_english_summary: "Enable automatic schema.org JSON-LD metadata.",
        fixable: true,
        estimated_score_gain: 5,
        status: "open",
      },
    ],
  };

  const mockApi = {
    get: async (url) => {
      if (url === "/api/admin/notifications") {
        return {
          ok: true,
          unread_count: 1,
          notifications: [
            { id: "ntf_1", title: "Grex AI Health Scorecard: 85/100", body_text: "Delta +10 pts", action_url: "/admin/messages", is_read: false },
          ],
          latest_audit: sampleAudit,
        };
      }
      if (url === "/api/grex/memory") {
        return {
          ok: true,
          memories: [
            { memory_id: "mem_1", category: "brand_voice", memory_key: "primary_tone", summary_text: "Plain-English tone.", confidence_bps: 9500, is_pinned: true },
          ],
        };
      }
      return {};
    },
    post: async (url) => {
      if (url.includes("/preview-fix")) {
        return {
          ok: true,
          finding_id: "fnd_1",
          snapshot_id: "snap_1",
          bundle_sha256: "a".repeat(64),
          payload_sha256: "b".repeat(64),
          approval_token: "btok_m4_test",
          severity: "Safe",
          current_total_score: 85,
          projected_total_score: 90,
          projected_delta_str: "+5",
          projected_grade: "A",
          table_changes: [{ table: "site_settings", operation: "UPSERT", key: "seo_schema_enabled", before: "0", after: "1" }],
          file_changes: [{ path: "themes/default-starter/templates/parts/header.grab.html", change: "Enable schema.org" }],
          regression_warnings: ["Zero breaking changes; 1-click SHA-256 rollback ready."],
        };
      }
      return { ok: true };
    },
    del: async () => ({ ok: true }),
  };

  await syncNotificationsBell(mockApi, null, doc);
  assert.equal(notifBtn.querySelectorAll("svg").length, 1, "#cms-notif-btn must keep 1 SVG icon");
  assert.equal(doc.getElementById("cms-notif-badge").textContent, "1");

  const root = makeNode("section");
  const view = mountMessages(root, mockApi, "admin", {
    doc,
    initialAudit: sampleAudit,
    initialMemories: [{ memory_id: "mem_1", category: "brand_voice", memory_key: "primary_tone", summary_text: "Plain-English tone.", confidence_bps: 9500, is_pinned: true }],
  });

  assert.equal(root.querySelectorAll("progress.cms-pillar-progress").length, 6, "Expected 6 native <progress> pillar bars");
  assert.equal(doc.getElementById("cms-health-ring").getAttribute("aria-valuenow"), "85");
  assert.equal(doc.getElementById("cms-health-delta-pill").textContent, "Delta +10");

  const previewBtn = root.querySelectorAll("*").find((n) => n.getAttribute("data-preview-fix-id") === "fnd_1");
  assert.ok(previewBtn, "Expected Preview & Fix button on fixable finding");
  previewBtn.click();
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(doc.getElementById("cms-apply-fix-btn"), "Expected Approve & Apply Fix button in blast-radius drawer");

  view.dispose();
  const metrics = doc.getMetrics();
  assert.equal(metrics.divCount, 0);
  assert.equal(metrics.innerHTMLWriteCount, 0);
  assert.equal(metrics.inlineStyleCount, 0);
});
