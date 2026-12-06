#!/usr/bin/env python3
"""
What this file does: End-to-end Milestone 5D (v1.11.0) Visual Menu, Navigation & Redirect Manager verification suite
(Windows + Ubuntu 24.04 WSL compatible) testing 011 migrations + .down.sql reversibility, dedicated power_db pool
isolation (main at 127/128), 3-pane nested menus (depth <= 3, cycle/XSS checks) with server-side conditional
visibility pruning (omitting hidden links and subtrees from emitted HTML), 301/302 redirect precedence + DFS
cycle detection (422), bounded 404 hit logging + 1-click resolve, and zero-<div> HTML output.
What happens if deleted: Cross-OS HTTP and database verification for Milestone 5D (v1.11.0) is lost.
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


def resolve_grab_bin():
    env_bin = os.environ.get("GRAB_BIN", "").strip()
    if env_bin and os.path.exists(env_bin):
        return env_bin
    if os.name == "nt":
        for cand in (
            r"C:\Program Files\GRAB\grab.exe",
            r"C:\Development\grab.progress\dist\grab-windows-amd64.exe",
        ):
            if os.path.exists(cand):
                return cand
    for name in ("grab", "grab-linux-amd64"):
        found = shutil.which(name)
        if found:
            return found
    for cand in ("/usr/local/bin/grab", "/usr/bin/grab"):
        if os.path.exists(cand):
            return cand
    raise FileNotFoundError("Could not locate grab CLI binary")


GRAB_BIN = resolve_grab_bin()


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
    tmp_dir = tempfile.mkdtemp(prefix="gl_v1110_test_")
    proc = None
    log_fh = None
    try:
        print("[1/6] Checking canonical format, grab check, and 011 migration + .down.sql reversibility...")
        for rel in [
            "src/app.grab",
            "migrations/011_power_navigation.grab",
            "migrations/011_power_navigation_postgres.grab",
            "migrations/011_power_navigation_mariadb.grab",
        ]:
            run_grab(["check", "--platform-config", "grab.platform.json", rel])
            fmt = run_grab(["format", rel])
            with open(os.path.join(ROOT, rel), "r", encoding="utf-8") as f:
                assert fmt.stdout == f.read(), f"{rel} is not canonically formatted"

        upg_db = os.path.join(tmp_dir, "upgrade.db")
        upg_cfg = os.path.join(tmp_dir, "upg_db.json")
        with open(upg_cfg, "w", encoding="utf-8") as f:
            json.dump({"connections": {"main": {"driver": "sqlite", "path": upg_db}}}, f)
        run_grab(["migrate", "--db-config", upg_cfg, "--allow-db", "main:migrate", "migrations/010_power_media.grab"])
        run_grab(["migrate", "--db-config", upg_cfg, "--allow-db", "main:migrate", "migrations/011_power_navigation.grab"])
        conn = sqlite3.connect(upg_db)
        tbls = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
        expected_v11 = {"cms_menus", "cms_menu_items", "cms_redirects", "cms_not_found_logs"}
        assert expected_v11.issubset(tbls), f"Missing v11 tables: {expected_v11 - tbls}"
        with open(os.path.join(ROOT, "migrations", "011_power_navigation.down.sql"), "r", encoding="utf-8") as df:
            conn.executescript(df.read())
        tbls_after = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
        assert not (expected_v11 & tbls_after), "v11 tables were not cleanly rolled back by 011 .down.sql"
        conn.close()

        db_path = os.path.join(tmp_dir, "v1110.db")
        db_cfg = os.path.join(tmp_dir, "db.json")
        with open(db_cfg, "w", encoding="utf-8") as f:
            json.dump(
                {
                    "connections": {
                        "main": {"driver": "sqlite", "path": db_path},
                        "power": {"driver": "sqlite", "path": db_path},
                    }
                },
                f,
            )
        run_grab(["migrate", "--db-config", db_cfg, "--allow-db", "main:migrate", "migrations/011_power_navigation.grab"])
        run_grab(["run", "--db-config", db_cfg, "--allow-db", "main:read-write", "--allow-read", ".", "migrations/seed.grab"])

        uploads_dir = os.path.join(tmp_dir, "uploads")
        os.makedirs(uploads_dir, exist_ok=True)
        env = os.environ.copy()
        env["GRABLAB_UPLOAD_DIR"] = uploads_dir
        env["GRABLAB_MASTER_KEY"] = "0123456789abcdef0123456789abcdef"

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
                "--allow-db",
                "power:read-write",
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

        print("[2/6] Testing power_db isolation, RBAC, CSRF, MCP Bearer rejection, and zero-<div> HTML...")
        admin = Client(port)
        admin.login("admin@example.com", "AdminPass12345!", setup=True, name="Admin Owner")
        for email, role, pw in [
            ("editor@example.com", "editor", "EditorPass12345!"),
            ("author@example.com", "author", "AuthorPass12345!"),
            ("viewer@example.com", "viewer", "ViewerPass12345!"),
        ]:
            st, _, _, raw, _ = admin.req(
                "POST", "/api/admin/users", {"email": email, "display_name": role.title(), "role": role, "password": pw}
            )
            assert st == 201, f"Create {role} failed: {st} {raw}"

        editor = Client(port)
        editor.login("editor@example.com", "EditorPass12345!")
        author = Client(port)
        author.login("author@example.com", "AuthorPass12345!")
        viewer = Client(port)
        viewer.login("viewer@example.com", "ViewerPass12345!")

        st, _, _, raw, m_init = editor.req("GET", "/api/admin/menus")
        assert st == 200 and m_init["power_db_dedicated"] is True and m_init["power_db_alias"] == "power", raw
        st, _, _, raw, r_init = editor.req("GET", "/api/admin/redirects")
        assert st == 200 and r_init["power_db_dedicated"] is True and r_init["power_db_alias"] == "power", raw

        for adm_path in ("/admin/menus", "/admin/redirects"):
            st, _, _, html_adm, _ = editor.req("GET", adm_path)
            assert st == 200 and "<div" not in html_adm.lower(), f"Forbidden <div> on {adm_path}"
            assert author.req("GET", adm_path)[0] == 403
            assert viewer.req("GET", adm_path)[0] == 403

        assert http_req(port, "GET", "/api/admin/redirects")[0] == 401
        assert http_req(port, "GET", "/api/admin/redirects", headers={"Authorization": "Bearer mcp_tok"})[0] == 401
        assert editor.req("POST", "/api/admin/redirects", {"source_path": "/x", "target_path": "/y"}, omit_csrf=True)[0] == 403

        print("[3/6] Testing 3-pane nested menus (depth <= 3) and server-side conditional visibility pruning...")
        st, _, _, raw, ep_res = editor.req(
            "POST",
            "/api/entries",
            {"content_type": "page", "slug": "about-us", "title": "About Us", "status": "published", "body_html": "About"},
        )
        assert st == 201, raw
        about_eid = ep_res["entry"]["id"]

        st, _, _, raw, cm_res = editor.req(
            "POST",
            "/api/admin/menus",
            {"slug": "power-primary", "name": "Power Primary", "location": "primary", "description": "5D nav"},
        )
        assert st == 201, f"Create cms_menu failed: {st} {raw}"
        cmenu_id = cm_res["menu"]["id"]
        assert cmenu_id.startswith("cmenu_"), cm_res

        # Depth 4 (5th level) rejected with 400
        assert editor.req("PUT", f"/api/admin/menus/{cmenu_id}/items", {"items": [
            {"client_id": "d0", "parent_key": "", "label": "L0", "link_type": "custom", "target_url": "/0"},
            {"client_id": "d1", "parent_key": "d0", "label": "L1", "link_type": "custom", "target_url": "/1"},
            {"client_id": "d2", "parent_key": "d1", "label": "L2", "link_type": "custom", "target_url": "/2"},
            {"client_id": "d3", "parent_key": "d2", "label": "L3", "link_type": "custom", "target_url": "/3"},
            {"client_id": "d4", "parent_key": "d3", "label": "L4", "link_type": "custom", "target_url": "/4"},
        ]})[0] == 400

        # Invalid visibility rule rejected with 422
        assert editor.req("PUT", f"/api/admin/menus/{cmenu_id}/items", {"items": [
            {"client_id": "bad", "parent_key": "", "label": "Bad", "link_type": "custom", "target_url": "/x", "visibility_rules": {"mode": "all", "rules": [{"subject": "evil.exec", "op": "eq", "value": "1"}]}},
        ]})[0] == 422

        # Save depth-3 valid tree with conditional visibility on auth + role + entry
        st, _, _, raw, _ = editor.req("PUT", f"/api/admin/menus/{cmenu_id}/items", {"items": [
            {"client_id": "home", "parent_key": "", "label": "Home", "link_type": "custom", "target_url": "/"},
            {"client_id": "about", "parent_key": "home", "label": "About", "link_type": "entry", "entry_id": about_eid},
            {"client_id": "portal", "parent_key": "", "label": "Members Only", "link_type": "custom", "target_url": "/member-area", "visibility_rules": {"mode": "all", "rules": [{"subject": "auth.is_authenticated", "op": "eq", "value": True}]}},
            {"client_id": "desk", "parent_key": "portal", "label": "Editorial Desk", "link_type": "custom", "target_url": "/editor-desk", "visibility_rules": {"mode": "any", "rules": [{"subject": "user.role", "op": "in", "value": ["admin", "editor"]}]}},
            {"client_id": "tier", "parent_key": "desk", "label": "Deep Tier", "link_type": "custom", "target_url": "/deep-tier"},
        ]})
        assert st == 200, f"Save cms_menu_items failed: {st} {raw}"

        # Guest request to GET / and GET /api/menus/primary must NOT contain hidden links or subtree
        st, _, _, guest_home, _ = http_req(port, "GET", "/")
        assert st == 200 and "<div" not in guest_home.lower()
        assert 'href="/about-us"' in guest_home
        for hidden_url in ("/member-area", "/editor-desk", "/deep-tier"):
            assert hidden_url not in guest_home, f"Guest HTML leaked hidden link {hidden_url}"

        # Authenticated Editor request to GET / MUST see /member-area, /editor-desk, /deep-tier
        st, _, _, ed_home, _ = editor.req("GET", "/")
        assert st == 200
        for want_url in ("/member-area", "/editor-desk", "/deep-tier"):
            assert want_url in ed_home, f"Editor HTML missing unlocked link {want_url}"

        # Authenticated Viewer request sees /member-area (auth=true) but NOT /editor-desk or /deep-tier (role != admin/editor)
        st, _, _, vw_home, _ = viewer.req("GET", "/")
        assert st == 200 and "/member-area" in vw_home and "/editor-desk" not in vw_home and "/deep-tier" not in vw_home

        # Rename entry slug -> menu cache invalidated & resolved URL updates automatically!
        assert editor.req("PUT", f"/api/entries/{about_eid}", {"slug": "about-grablab"})[0] == 200
        st, _, _, _, pm_after = http_req(port, "GET", "/api/menus/primary")
        assert st == 200 and pm_after["menu"]["items"][0]["children"][0]["url"] == "/about-grablab", pm_after

        print("[4/6] Testing 301/302 redirects, DFS cycle detection (422), and hit counters...")
        assert editor.req("POST", "/api/admin/redirects", {"source_path": "/self", "target_path": "/self", "status_code": 301})[0] == 422
        assert editor.req("POST", "/api/admin/redirects", {"source_path": "/admin/hack", "target_path": "/about-grablab", "status_code": 301})[0] == 422
        assert editor.req("POST", "/api/admin/redirects", {"source_path": "/bad-js", "target_path": "javascript:alert(1)", "status_code": 301})[0] == 422
        assert editor.req("POST", "/api/admin/redirects", {"source_path": "/about-grablab", "target_path": "/", "status_code": 301})[0] == 409

        assert editor.req("POST", "/api/admin/redirects", {"source_path": "/hop-a", "target_path": "/hop-b", "status_code": 301})[0] == 201
        assert editor.req("POST", "/api/admin/redirects", {"source_path": "/hop-b", "target_path": "/hop-c", "status_code": 302})[0] == 201
        # /hop-c -> /hop-a closes cycle -> 422 DFS rejection!
        st_cyc, _, _, raw_cyc, _ = editor.req("POST", "/api/admin/redirects", {"source_path": "/hop-c", "target_path": "/hop-a", "status_code": 301})
        assert st_cyc == 422 and "redirect_cycle_detected" in raw_cyc, f"Expected DFS 422 cycle error, got {st_cyc} {raw_cyc}"

        # Multi-segment redirect test
        assert editor.req("POST", "/api/admin/redirects", {"source_path": "/legacy/promo/summer", "target_path": "/about-grablab", "status_code": 301})[0] == 201
        st, hdrs, _, _, _ = http_req(port, "GET", "/hop-a")
        assert st == 301 and hdrs.get("location") == "/hop-b"
        st, hdrs, _, _, _ = http_req(port, "GET", "/hop-b")
        assert st == 302 and hdrs.get("location") == "/hop-c"
        st, hdrs, _, _, _ = http_req(port, "GET", "/legacy/promo/summer")
        assert st == 301 and hdrs.get("location") == "/about-grablab"

        st, _, _, _, rlist = editor.req("GET", "/api/admin/redirects")
        assert st == 200 and rlist["kpis"]["total_hits"] >= 3
        hop_a_rule = next(r for r in rlist["redirects"] if r["source_path"] == "/hop-a")
        assert hop_a_rule["hit_count"] == 1 and hop_a_rule["hit_count_str"] == "1"

        print("[5/6] Testing bounded 404 hit logger and 1-click resolve...")
        for _ in range(2):
            st404, _, _, _, _ = http_req(
                port,
                "GET",
                "/missing-offer?utm_source=ads&token=secret99",
                headers={"Referer": "https://ref.example.org/promo?secret=drop"},
            )
            assert st404 == 404

        st, _, _, raw, nflist = editor.req("GET", "/api/admin/not-found-logs?filter=unresolved")
        assert st == 200, raw
        nf_hit = next((x for x in nflist["not_found_logs"] if x["request_path"] == "/missing-offer"), None)
        assert nf_hit is not None and nf_hit["hit_count"] == 2 and nf_hit["hit_count_str"] == "2", nflist
        assert "secret" not in nf_hit["last_referrer"]

        st, _, _, raw, res_nf = editor.req(
            "POST",
            f"/api/admin/not-found-logs/{nf_hit['id']}/resolve",
            {"target_path": "/about-grablab", "status_code": 301, "notes": "1-click fix"},
        )
        assert st == 201 and res_nf["not_found_log"]["resolved_redirect_id"] == res_nf["redirect"]["id"], raw
        st_live, hdrs_live, _, _, _ = http_req(port, "GET", "/missing-offer")
        assert st_live == 301 and hdrs_live.get("location") == "/about-grablab"

        print("[6/6] Verifying legacy slug_history 301 still works behind manual cms_redirects...")
        st_sh, hdrs_sh, _, _, _ = http_req(port, "GET", "/about-us")
        assert st_sh == 301 and hdrs_sh.get("location") == "/about-grablab"

        print("ALL Milestone 5D (v1.11.0) checks PASSED!")
    finally:
        if proc is not None:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except Exception:
                proc.kill()
        if log_fh is not None:
            log_fh.close()
        shutil.rmtree(tmp_dir, ignore_errors=True)


if __name__ == "__main__":
    main()
