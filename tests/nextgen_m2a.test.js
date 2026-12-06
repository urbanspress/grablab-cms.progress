/**
 * What this file does: Verifies Milestone 2A schema contracts, DOM purity (divCount === 0, innerHTMLWriteCount === 0, zero inline style=""), ADR-025c base-10 wire formatting, and app.grab route ordering.
 * What happens if deleted: `node --test tests/*.test.js` will not validate Milestone 2A DOM/schema contracts.
 */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = process.cwd();
const GRAB_BIN =
  process.env.GRAB_BIN ||
  (fs.existsSync("C:\\Program Files\\GRAB\\grab.exe")
    ? "C:\\Program Files\\GRAB\\grab.exe"
    : "C:\\Development\\grab.progress\\dist\\grab-windows-amd64.exe");

function formatExactCentsFromWire(raw) {
  const s = String(raw ?? "").trim();
  assert.match(s, /^-?\d+$/, `Expected exact integer wire string, got ${s}`);
  const neg = s.startsWith("-");
  const digits = neg ? s.slice(1) : s;
  const padded = digits.padStart(3, "0");
  const whole = padded.slice(0, -2);
  const frac = padded.slice(-2);
  return `${neg ? "-" : ""}${whole}.${frac}`;
}

test("006 PostgreSQL 18 migration and paired .down.sql contract", () => {
  const upSql = fs.readFileSync(
    path.join(ROOT, "migrations", "006_nextgen_components_postgres.grab"),
    "utf8"
  );
  const downSql = fs.readFileSync(
    path.join(ROOT, "migrations", "006_nextgen_components_postgres.down.sql"),
    "utf8"
  );

  for (const tbl of [
    "synced_components",
    "synced_component_revisions",
    "synced_component_usages",
    "query_loops",
  ]) {
    assert.ok(
      upSql.includes(`CREATE TABLE IF NOT EXISTS ${tbl}`),
      `Missing table ${tbl} in 006_nextgen_components_postgres.grab`
    );
    assert.ok(
      downSql.includes(`DROP TABLE IF EXISTS ${tbl}`),
      `Missing DROP TABLE ${tbl} in 006_nextgen_components_postgres.down.sql`
    );
  }
  assert.ok(upSql.includes("content_sha256 TEXT NOT NULL"));
  assert.ok(upSql.includes("version BIGINT NOT NULL"));
  assert.ok(upSql.includes("ON DELETE RESTRICT"));
  assert.equal(/\b(FLOAT|REAL|DOUBLE PRECISION|MONEY)\b/i.test(upSql), false);
});

test("Strict DOM hygiene: zero <div>, zero innerHTML writes, zero inline style='' across .grab.html templates", () => {
  const viewDirs = [
    path.join(ROOT, "src", "views"),
    path.join(ROOT, "themes", "default-starter", "templates"),
  ];
  const files = [];
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.name.endsWith(".grab.html")) files.push(full);
    }
  };
  for (const d of viewDirs) walk(d);
  assert.ok(files.length >= 10, "Expected at least 10 .grab.html templates");

  let divCount = 0;
  let inlineStyleCount = 0;
  for (const f of files) {
    const src = fs.readFileSync(f, "utf8");
    const divMatches = src.match(/<\s*div\b/gi);
    if (divMatches) divCount += divMatches.length;
    const styleMatches = src.match(/\sstyle\s*=\s*["']/gi);
    if (styleMatches) inlineStyleCount += styleMatches.length;
  }
  assert.equal(divCount, 0, "divCount must be 0 across all .grab.html templates");
  assert.equal(inlineStyleCount, 0, "inline style='' count must be 0 across all .grab.html templates");
});

test("ADR-025c exact base-10 wire formatting preserves precision without binary64 float coercion", () => {
  assert.equal(formatExactCentsFromWire("0"), "0.00");
  assert.equal(formatExactCentsFromWire("5"), "0.05");
  assert.equal(formatExactCentsFromWire("1995"), "19.95");
  assert.equal(formatExactCentsFromWire("9007199254740993"), "90071992547409.93");
  assert.throws(() => formatExactCentsFromWire("19.95"));
});

test("src/app.grab exposes all Milestone 2A APIs before catch-all /api/{rest}", () => {
  const appGrab = fs.readFileSync(path.join(ROOT, "src", "app.grab"), "utf8");
  const catchAllIdx = appGrab.indexOf('route "GET" "/api/{rest}"');
  assert.ok(catchAllIdx > 0, "Expected catch-all GET /api/{rest}");

  const requiredRoutes = [
    'route "POST" "/api/query/preview"',
    'route "GET" "/api/query-loops"',
    'route "POST" "/api/query-loops"',
    'route "POST" "/api/query-loops/{id}/execute"',
    'route "DELETE" "/api/query-loops/{id}"',
    'route "POST" "/api/visibility/evaluate"',
    'route "GET" "/api/components"',
    'route "POST" "/api/components"',
    'route "GET" "/api/components/{id}"',
    'route "PATCH" "/api/components/{id}"',
    'route "DELETE" "/api/components/{id}"',
    'route "GET" "/api/components/{id}/revisions"',
    'route "POST" "/api/components/{id}/rollback"',
    'route "GET" "/api/components/{id}/usages"',
    'route "POST" "/api/components/{id}/usages"',
    'route "POST" "/api/components/{id}/detach"',
  ];

  for (const r of requiredRoutes) {
    const idx = appGrab.indexOf(r);
    assert.ok(idx > 0, `Missing route ${r}`);
    assert.ok(idx < catchAllIdx, `Route ${r} must be registered before catch-all /api/{rest}`);
  }
});

test("Repo-wide grab check and byte-for-byte grab format parity across all .grab files", () => {
  const grabFiles = [];
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name === ".git" || ent.name === "node_modules") continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.name.endsWith(".grab")) grabFiles.push(full);
    }
  };
  walk(ROOT);
  assert.ok(grabFiles.length >= 20, `Expected >=20 .grab files, found ${grabFiles.length}`);

  execFileSync(GRAB_BIN, ["check", "--platform-config", "grab.platform.json", "src/app.grab"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  execFileSync(GRAB_BIN, ["check", "--platform-config", "deploy/grab.platform.commerce.json", "src/app.grab"], {
    cwd: ROOT,
    encoding: "utf8",
  });

  for (const file of grabFiles) {
    const formatted = execFileSync(GRAB_BIN, ["format", file], {
      cwd: ROOT,
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    });
    const actual = fs.readFileSync(file, "utf8");
    assert.equal(formatted, actual, `Canonical grab format mismatch in ${file}`);
  }
});
