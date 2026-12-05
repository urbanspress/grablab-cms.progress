#!/usr/bin/env python3
"""
What this file does: End-to-end Milestone 2A integration test suite verifying 006 migrations + .down.sql reversibility,
parameterized Query Loop SQLi rejection (422), server-side Conditional Visibility suppression (zero DOM leaks),
and Global Synced Components CRUD, propagation, ON DELETE RESTRICT (409), SHA-256 rollback, and detach.
What happens if deleted: Live HTTP integration coverage for Milestone 2A in GrabLab CMS is lost.
"""

import http.client
import json
import os
import shutil
import socket
import sqlite3
import subprocess
import tempfile
import time

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
DEFAULT_GRAB = (
    r"C:\Program Files\GRAB\grab.exe"
    if os.path.exists(r"C:\Program Files\GRAB\grab.exe")
    else r"C:\Development\grab.progress\dist\grab-windows-amd64.exe"
)
GRAB_BIN = os.environ.get("GRAB_BIN", DEFAULT_GRAB)


def run_grab(args, env=None):
    merged = os.environ.copy()
    if env:
        merged.update(env)
    res = subprocess.run(
        [GRAB_BIN] + args,
        cwd=ROOT,
        env=merged,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    if res.returncode != 0:
        raise AssertionError(
            f"grab {' '.join(args)} failed ({res.returncode}):\nSTDOUT:\n{res.stdout}\nSTDERR:\n{res.stderr}"
        )
    return res


def find_free_port():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def http_req(port, method, path, body=None, headers=None):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    hdrs = dict(headers or {})
    payload = None
    if body is not None:
        if isinstance(body, (dict, list)):
            payload = json.dumps(body).encode("utf-8")
            hdrs.setdefault("Content-Type", "application/json")
        else:
            payload = body.encode("utf-8") if isinstance(body, str) else body
    conn.request(method, path, body=payload, headers=hdrs)
    resp = conn.getresponse()
    raw = resp.read().decode("utf-8", errors="replace")
    r_hdrs = {k.lower(): v for k, v in resp.getheaders()}
    cookies = resp.headers.get_all("Set-Cookie") or []
    conn.close()
    parsed = None
    if "application/json" in r_hdrs.get("content-type", ""):
        try:
            parsed = json.loads(raw)
        except Exception:
            parsed = None
    return resp.status, r_hdrs, cookies, raw, parsed


def extract_cookie(set_cookies, name="grablab_session"):
    for sc in set_cookies:
        first = sc.split(";", 1)[0].strip()
        if first.startswith(name + "="):
            return first
    return ""


class Client:
    def __init__(self, port):
        self.port = port
        self.cookie = ""
        self.csrf = ""

    def login(self, email, password, setup=False, name="Admin"):
        path = "/api/auth/setup" if setup else "/api/auth/login"
        body = {"email": email, "password": password}
        if setup:
            body["display_name"] = name
        st, _, cookies, raw, js = http_req(self.port, "POST", path, body)
        assert st in (200, 201), f"Auth failed {path}: {st} {raw}"
        self.cookie = extract_cookie(cookies)
        self.csrf = js["csrf_token"]
        return js

    def req(self, method, path, body=None, headers=None, omit_csrf=False, omit_cookie=False):
        hdrs = dict(headers or {})
        if not omit_cookie and self.cookie:
            hdrs.setdefault("Cookie", self.cookie)
        if not omit_csrf and self.csrf and method in ("POST", "PUT", "PATCH", "DELETE"):
            hdrs.setdefault("X-CSRF-Token", self.csrf)
        return http_req(self.port, method, path, body=body, headers=hdrs)


def main():
    tmp_dir = tempfile.mkdtemp(prefix="gl_v160_test_")
    proc = None
    try:
        print("[1/5] Checking canonical format, grab check & 006 migration + .down.sql reversibility...")
        for rel in [
            "src/app.grab",
            "migrations/006_nextgen_components.grab",
            "migrations/006_nextgen_components_postgres.grab",
            "migrations/006_nextgen_components_mariadb.grab",
        ]:
            run_grab(["check", "--platform-config", "grab.platform.json", rel])
            fmt = run_grab(["format", rel])
            with open(os.path.join(ROOT, rel), "r", encoding="utf-8") as f:
                assert fmt.stdout == f.read(), f"{rel} is not canonically formatted"

        # Test 005 -> 006 upgrade + .down.sql rollback + fresh 006
        upg_db = os.path.join(tmp_dir, "upgrade.db")
        upg_cfg = os.path.join(tmp_dir, "upg_db.json")
        with open(upg_cfg, "w", encoding="utf-8") as f:
            json.dump({"connections": {"main": {"driver": "sqlite", "path": upg_db}}}, f)
        run_grab(["migrate", "--db-config", upg_cfg, "--allow-db", "main:migrate", "migrations/005_author_schema.grab"])
        run_grab(["migrate", "--db-config", upg_cfg, "--allow-db", "main:migrate", "migrations/006_nextgen_components.grab"])
        conn = sqlite3.connect(upg_db)
        tbls = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
        assert {"synced_components", "synced_component_revisions", "synced_component_usages", "query_loops"}.issubset(tbls)
        with open(os.path.join(ROOT, "migrations", "006_nextgen_components.down.sql"), "r", encoding="utf-8") as df:
            conn.executescript(df.read())
        tbls_after = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
        assert not ({"synced_components", "synced_component_revisions", "synced_component_usages", "query_loops"} & tbls_after)
        conn.close()

        # Fresh 006 live server DB
        db_path = os.path.join(tmp_dir, "v160.db")
        db_cfg = os.path.join(tmp_dir, "db.json")
        with open(db_cfg, "w", encoding="utf-8") as f:
            json.dump({"connections": {"main": {"driver": "sqlite", "path": db_path}}}, f)
        run_grab(["migrate", "--db-config", db_cfg, "--allow-db", "main:migrate", "migrations/006_nextgen_components.grab"])
        run_grab(["run", "--db-config", db_cfg, "--allow-db", "main:read-write", "--allow-read", ".", "migrations/seed.grab"])
        run_grab(["run", "--db-config", db_cfg, "--allow-db", "main:read-write", "--allow-read", ".", "migrations/seed_commerce.grab"])
        run_grab(["run", "--db-config", db_cfg, "--allow-db", "main:read-write", "--allow-read", ".", "migrations/seed_author.grab"])

        uploads_dir = os.path.join(tmp_dir, "uploads")
        os.makedirs(uploads_dir, exist_ok=True)
        env = os.environ.copy()
        env["GRABLAB_UPLOAD_DIR"] = uploads_dir
        env["GRABLAB_MASTER_KEY"] = "test-master-key-01234567890123456789"
        log_path = os.path.join(tmp_dir, "srv.log")
        log_fh = open(log_path, "w", encoding="utf-8")
        port = find_free_port()
        proc = subprocess.Popen(
            [
                GRAB_BIN,
                "serve",
                "--addr",
                f"127.0.0.1:{port}",
                "--allow-scripts",
                "--db-config",
                db_cfg,
                "--allow-db",
                "main:read-write",
                "--platform-config",
                "grab.platform.json",
                "--allow-cache",
                "cms:read-write",
                "--allow-cache",
                "cms:limit",
                "--allow-env",
                "GRABLAB_UPLOAD_DIR,GRABLAB_MASTER_KEY",
                "--allow-read",
                ".",
                "--allow-read",
                uploads_dir,
                "--allow-write",
                uploads_dir,
                "--static",
                "public",
                "src/app.grab",
            ],
            cwd=ROOT,
            env=env,
            stdout=log_fh,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
        )

        ready = False
        for _ in range(100):
            try:
                st, _, _, _, _ = http_req(port, "GET", "/_health")
                if st == 200:
                    ready = True
                    break
            except Exception:
                pass
            time.sleep(0.15)
        if not ready:
            log_fh.flush()
            with open(log_path, "r", encoding="utf-8", errors="replace") as lf:
                raise AssertionError(f"Server did not become ready. Log:\n{lf.read()}")

        admin = Client(port)
        admin.login("admin@example.com", "AdminPass12345!", setup=True, name="Admin Owner")
        st, _, _, raw, _ = admin.req("POST", "/api/admin/users", {"email": "viewer@example.com", "display_name": "Viewer User", "role": "viewer", "password": "ViewerPass12345!"})
        assert st == 201, f"Create viewer failed: {st} {raw}"
        viewer = Client(port)
        viewer.login("viewer@example.com", "ViewerPass12345!")

        # Seed a guide entry & product
        st, _, _, raw, post_res = admin.req("POST", "/api/entries", {
            "content_type": "post",
            "slug": "pgx-query-loops-guide",
            "title": "PostgreSQL 18 Query Loops Guide",
            "status": "published",
            "body_html": "<p>Parameterized SQL guide.</p>",
        })
        assert st == 201, f"Create entry failed: {st} {raw}"
        entry_id = post_res["entry"]["id"]

        st, _, _, raw, prod_res = admin.req("POST", "/api/admin/commerce/products", {
            "title": "NextGen Kit",
            "slug": "nextgen-kit",
            "sku": "NG-KIT-01",
            "kind": "digital",
            "price": "24.95",
            "status": "published",
            "active": True,
        })
        assert st == 201, f"Create product failed: {st} {raw}"

        print("[2/5] Testing Visual Query Loop preview, WHERE EXISTS taxonomy queries, and SQLi 422 rejections...")
        # Assign existing category term (id=1 uncategorized) or create guides term
        st, _, _, raw, tax_res = admin.req("POST", "/api/admin/taxonomies/category/terms", {"slug": "guides", "name": "Guides"})
        assert st in (201, 409), f"Create term failed: {st} {raw}"
        st, _, _, raw, terms_res = admin.req("GET", "/api/admin/taxonomies/category/terms")
        assert st == 200
        guide_term_id = [t["id"] for t in terms_res["terms"] if t["slug"] == "guides"][0]
        st, _, _, raw, _ = admin.req("PUT", f"/api/admin/entries/{entry_id}/terms", {"term_ids": [guide_term_id]})
        assert st == 200, f"Assign term failed: {st} {raw}"

        st, _, _, raw, q_res = admin.req("POST", "/api/query/preview", {
            "source_table": "entries",
            "content_type_slug": "post",
            "taxonomy_terms": [{"taxonomy": "category", "term_slug": "guides"}],
            "filters": [{"field": "status", "op": "eq", "value": "published"}],
            "sort": [{"field": "id", "dir": "desc"}],
            "limit": 10,
            "offset": 0,
        })
        assert st == 200, f"Query preview failed: {st} {raw}"
        assert "EXISTS (SELECT 1 FROM entry_terms et" in q_res["compiled_sql"]
        assert "SELECT DISTINCT" not in q_res["compiled_sql"]
        assert len(q_res["items"]) == 1 and q_res["items"][0]["slug"] == "pgx-query-loops-guide"

        # Exact int64 product query + ADR-025c base-10 wire strings
        st, _, _, raw, p_qres = admin.req("POST", "/api/query/preview", {
            "source_table": "products",
            "filters": [{"field": "price_cents", "op": "gte", "value": "1995"}],
            "limit": 10,
        })
        assert st == 200, f"Product query preview failed: {st} {raw}"
        assert len(p_qres["items"]) >= 1
        assert p_qres["items"][0]["price_cents_str"] == "2495"
        assert p_qres["items"][0]["price_formatted"] == "24.95"

        # SQL injection / un-allowlisted identifier / float rejections (422)
        sqli_payloads = [
            {"source_table": "users"},
            {"source_table": "entries; DROP TABLE users--"},
            {"source_table": "entries", "filters": [{"field": "password_hash", "op": "eq", "value": "x"}]},
            {"source_table": "entries", "filters": [{"field": "title = '1' OR '1'", "op": "eq", "value": "x"}]},
            {"source_table": "entries", "filters": [{"field": "status", "op": "UNION SELECT", "value": "published"}]},
            {"source_table": "products", "filters": [{"field": "price_cents", "op": "gte", "value": "19.95"}]},
            {"source_table": "entries", "sort": [{"field": "id; DELETE FROM entries", "dir": "asc"}]},
            {"source_table": "entries", "sort": [{"field": "title", "dir": "SIDEWAYS"}]},
            {"source_table": "entries", "limit": 500},
            {"source_table": "entries", "loop_depth": 5},
        ]
        for bad in sqli_payloads:
            st, _, _, raw, _ = admin.req("POST", "/api/query/preview", bad)
            assert st == 422, f"Expected 422 for {bad}, got {st} {raw}"

        # Viewer denied + CSRF check
        st, _, _, _, _ = viewer.req("POST", "/api/query/preview", {"source_table": "entries"})
        assert st == 403
        st, _, _, _, _ = admin.req("POST", "/api/query/preview", {"source_table": "entries"}, omit_csrf=True)
        assert st == 403

        # Save, execute, and delete a named query loop
        st, _, _, raw, ql_res = admin.req("POST", "/api/query-loops", {
            "slug": "published-guides",
            "name": "Published Guides",
            "descriptor": {
                "source_table": "entries",
                "taxonomy_terms": [{"taxonomy": "category", "term_slug": "guides"}],
                "filters": [{"field": "status", "op": "eq", "value": "published"}],
                "limit": 5,
            },
        })
        assert st == 201, f"Save query loop failed: {st} {raw}"
        ql_id = ql_res["query_loop"]["id"]
        st, _, _, _, ql_exec = admin.req("POST", f"/api/query-loops/{ql_id}/execute", {})
        assert st == 200 and len(ql_exec["items"]) == 1
        st, _, _, _, _ = admin.req("DELETE", f"/api/query-loops/{ql_id}")
        assert st == 200

        print("[3/5] Testing server-evaluated Conditional Visibility (zero hidden DOM leaks)...")
        cond_tree = {
            "element": "Section",
            "props": {"class": "cms-page-shell"},
            "children": [
                {"element": "Heading", "props": {"level": 2, "text": "Public Welcome"}},
                {
                    "element": "Section",
                    "props": {"class": "cms-admin-secret", "text": "ADMIN_ONLY_SECRET_BLOCK"},
                    "visibility_rules": {
                        "mode": "all",
                        "rules": [
                            {"subject": "auth.is_authenticated", "op": "eq", "value": True},
                            {"subject": "user.role", "op": "eq", "value": "admin"},
                            {"subject": "entry.price_cents", "op": "gte", "value": "2000"},
                        ],
                    },
                },
            ],
        }

        # Guest -> suppressed completely
        st, _, _, raw, v_guest = admin.req("POST", "/api/visibility/evaluate", {
            "tree": cond_tree,
            "context": {"is_authenticated": False, "user_role": "guest", "entry_fields": {"price_cents": "2500"}},
        })
        assert st == 200, f"Visibility eval guest failed: {st} {raw}"
        assert "Public Welcome" in v_guest["rendered_html"]
        assert "ADMIN_ONLY_SECRET_BLOCK" not in v_guest["rendered_html"]
        assert "cms-admin-secret" not in v_guest["rendered_html"]
        assert "display:none" not in v_guest["rendered_html"].lower() and "display: none" not in v_guest["rendered_html"].lower()
        assert "<div" not in v_guest["rendered_html"].lower() and "style=" not in v_guest["rendered_html"].lower()

        # Viewer -> suppressed completely
        st, _, _, _, v_view = admin.req("POST", "/api/visibility/evaluate", {
            "tree": cond_tree,
            "context": {"is_authenticated": True, "user_role": "viewer", "entry_fields": {"price_cents": "2500"}},
        })
        assert st == 200 and "ADMIN_ONLY_SECRET_BLOCK" not in v_view["rendered_html"]

        # Admin + price_cents >= 2000 -> emitted
        st, _, _, _, v_adm = admin.req("POST", "/api/visibility/evaluate", {
            "tree": cond_tree,
            "context": {"is_authenticated": True, "user_role": "admin", "entry_fields": {"price_cents": "2500"}},
        })
        assert st == 200 and "ADMIN_ONLY_SECRET_BLOCK" in v_adm["rendered_html"]

        # Un-allowlisted visibility subject -> 422
        st, _, _, _, _ = admin.req("POST", "/api/visibility/evaluate", {
            "visibility_rules": {"mode": "all", "rules": [{"subject": "db.password", "op": "eq", "value": "x"}]}
        })
        assert st == 422

        # Live public page with conditional grex_layout
        st_fld, _, _, raw_fld, _ = admin.req("POST", "/api/content-types/page/fields", {
            "field_key": "grex_layout",
            "label": "Grex Layout",
            "field_type": "json",
            "is_required": False,
        })
        assert st_fld in (200, 201, 409), f"Register grex_layout field failed: {st_fld} {raw_fld}"
        st, _, _, raw, _ = admin.req("POST", "/api/entries", {
            "content_type": "page",
            "slug": "vip-landing",
            "title": "VIP Landing",
            "status": "published",
            "custom_fields": {
                "grex_layout": {
                    "element": "Section",
                    "props": {"class": "cms-landing"},
                    "children": [
                        {"element": "Text", "props": {"text": "Public Intro Copy"}},
                        {
                            "element": "Section",
                            "props": {"class": "cms-vip-only", "text": "VIP_LIVE_ROUTE_SECRET"},
                            "visibility_rules": {
                                "mode": "all",
                                "rules": [
                                    {"subject": "auth.is_authenticated", "op": "eq", "value": True},
                                    {"subject": "user.role", "op": "eq", "value": "admin"},
                                ],
                            },
                        },
                    ],
                }
            },
        })
        assert st == 201, f"Create vip-landing failed: {st} {raw}"
        st_pub, _, _, pub_html, _ = http_req(port, "GET", "/vip-landing")
        assert st_pub == 200
        assert "Public Intro Copy" in pub_html
        assert "VIP_LIVE_ROUTE_SECRET" not in pub_html
        assert "cms-vip-only" not in pub_html
        st_adm, _, _, adm_html, _ = admin.req("GET", "/vip-landing")
        assert st_adm == 200 and "VIP_LIVE_ROUTE_SECRET" in adm_html

        print("[4/5] Testing Global Synced Components CRUD, propagation, ON DELETE RESTRICT (409), SHA-256 rollback & detach...")
        comp_v1_tree = {
            "element": "Section",
            "props": {"class": "cms-hero-v1"},
            "children": [{"element": "Heading", "props": {"level": 1, "text": "Hero v1: {headline}"}}],
        }
        st, _, _, raw, c_res = admin.req("POST", "/api/components", {
            "slug": "site-hero",
            "name": "Site Hero",
            "category": "hero",
            "tree": comp_v1_tree,
            "prop_schema": {"headline": {"type": "text", "default": "Default Headline"}},
        })
        assert st == 201, f"Create synced component failed: {st} {raw}"
        comp = c_res["component"]
        comp_id = comp["id"]
        sha_v1 = comp["content_sha256"]
        assert comp["version"] == 1 and len(sha_v1) == 64

        # Reject <div> or inline style inside synced component
        st, _, _, _, _ = admin.req("POST", "/api/components", {
            "slug": "bad-div-cmp",
            "name": "Bad Div",
            "category": "hero",
            "tree": {"element": "Section", "tag": "div"},
        })
        assert st == 422

        # Bind usage
        st, _, _, raw, u_res = admin.req("POST", f"/api/components/{comp_id}/usages", {
            "scope_type": "template",
            "scope_key": "home",
            "node_id": "hero_slot_1",
            "overrides": {"headline": "NextGen Launch"},
        })
        assert st == 201, f"Bind usage failed: {st} {raw}"
        usage_id = u_res["usage"]["id"]

        # Update component -> v2 + propagation count = 1
        comp_v2_tree = {
            "element": "Section",
            "props": {"class": "cms-hero-v2"},
            "children": [{"element": "Heading", "props": {"level": 1, "text": "Hero v2: {headline}"}}],
        }
        st, _, _, raw, upd_res = admin.req("PATCH", f"/api/components/{comp_id}", {
            "tree": comp_v2_tree,
            "change_note": "Upgrade hero copy to v2",
        })
        assert st == 200, f"Update component failed: {st} {raw}"
        assert upd_res["component"]["version"] == 2
        assert upd_res["component"]["content_sha256"] != sha_v1
        assert upd_res["propagated_usages_count"] == 1

        # Render SyncedComponent with prop override -> reflects v2 + NextGen Launch
        st, _, _, raw, sc_eval = admin.req("POST", "/api/visibility/evaluate", {
            "tree": {"element": "SyncedComponent", "props": {"component_id": comp_id, "overrides": {"headline": "NextGen Launch"}}},
        })
        assert st == 200 and "Hero v2: NextGen Launch" in sc_eval["rendered_html"]

        # ON DELETE RESTRICT -> 409 while usage active
        st, _, _, raw, del_409 = admin.req("DELETE", f"/api/components/{comp_id}")
        assert st == 409 and del_409["error"] == "component_in_use"

        # Revisions list + SHA-256 rollback to v1 -> version 3 matches sha_v1
        st, _, _, _, revs_res = admin.req("GET", f"/api/components/{comp_id}/revisions")
        assert st == 200 and len(revs_res["revisions"]) == 2
        st, _, _, raw, rb_res = admin.req("POST", f"/api/components/{comp_id}/rollback", {"target_version": 1})
        assert st == 200, f"Rollback failed: {st} {raw}"
        assert rb_res["component"]["version"] == 3
        assert rb_res["component"]["content_sha256"] == sha_v1
        assert rb_res["propagated_usages_count"] == 1

        # Detach usage -> returns independent subtree + resolved props; then DELETE succeeds
        st, _, _, raw, det_res = admin.req("POST", f"/api/components/{comp_id}/detach", {"usage_id": usage_id})
        assert st == 200 and det_res["detached"] is True and det_res["resolved_props"]["headline"] == "NextGen Launch"
        st, _, _, raw, _ = admin.req("DELETE", f"/api/components/{comp_id}")
        assert st == 200, f"Delete after detach failed: {st} {raw}"

        print("[5/5] ALL GRABLAB CMS v1.6.0 MILESTONE 2A INTEGRATION TESTS PASSED (100%)!")
    finally:
        if proc is not None:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except Exception:
                proc.kill()
        try:
            log_fh.close()
        except Exception:
            pass
        shutil.rmtree(tmp_dir, ignore_errors=True)


if __name__ == "__main__":
    main()
