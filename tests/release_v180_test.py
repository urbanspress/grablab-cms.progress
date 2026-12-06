#!/usr/bin/env python3
"""
What this file does: End-to-end Milestone 5A (v1.8.0) verification suite (Windows + Ubuntu 24.04 WSL compatible)
testing 008 migrations + .down.sql reversibility, dedicated power_db statement pool isolation (main at 127/128),
RBAC + CSRF + MCP Bearer rejection, 3-Pane Wix Studio Builder APIs, semantic <form>/<fieldset> rendering,
int64 numeric validation, honeypot + dwell-time + 429 rate-limit spam defenses, GRAB-E402 SSRF protection,
3x automatic webhook retries + manual replay, and formula-injection-safe CSV export.
What happens if deleted: Cross-OS HTTP and database verification for Milestone 5A (v1.8.0) is lost.
"""

import hashlib
import http.client
import http.server
import json
import os
import shutil
import socket
import sqlite3
import subprocess
import tempfile
import threading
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


class WebhookCapture:
    def __init__(self):
        self.lock = threading.Lock()
        self.requests = []
        self.fail_first_n = 2


def start_webhook_server(capture):
    class Handler(http.server.BaseHTTPRequestHandler):
        def do_POST(self):
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length).decode("utf-8", errors="replace")
            with capture.lock:
                idx = len(capture.requests) + 1
                capture.requests.append({
                    "attempt": idx,
                    "headers": {k.lower(): v for k, v in self.headers.items()},
                    "body": raw,
                })
                should_fail = idx <= capture.fail_first_n
            if should_fail:
                self.send_response(503)
                self.end_headers()
                self.wfile.write(b"temporary unavailable")
                return
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b'{"received":true}')

        def log_message(self, format, *args):
            pass

    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    port = srv.server_address[1]
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    return srv, port


def extract_hidden_input(html_str, field_name):
    marker = f'name="{field_name}" value="'
    idx = html_str.find(marker)
    assert idx >= 0, f"Missing hidden input {field_name} in form HTML"
    start = idx + len(marker)
    end = html_str.find('"', start)
    return html_str[start:end]


def main():
    tmp_dir = tempfile.mkdtemp(prefix="gl_v180_test_")
    proc = None
    log_fh = None
    wh_srv = None
    try:
        print("[1/5] Checking canonical format, grab check, and 008 migration + .down.sql reversibility...")
        for rel in [
            "src/app.grab",
            "migrations/008_power_forms.grab",
            "migrations/008_power_forms_postgres.grab",
            "migrations/008_power_forms_mariadb.grab",
        ]:
            run_grab(["check", "--platform-config", "grab.platform.json", rel])
            fmt = run_grab(["format", rel])
            with open(os.path.join(ROOT, rel), "r", encoding="utf-8") as f:
                assert fmt.stdout == f.read(), f"{rel} is not canonically formatted"

        # Test 007 -> 008 upgrade + .down.sql rollback
        upg_db = os.path.join(tmp_dir, "upgrade.db")
        upg_cfg = os.path.join(tmp_dir, "upg_db.json")
        with open(upg_cfg, "w", encoding="utf-8") as f:
            json.dump({"connections": {"main": {"driver": "sqlite", "path": upg_db}}}, f)
        run_grab(["migrate", "--db-config", upg_cfg, "--allow-db", "main:migrate", "migrations/007_nextgen_health_memory.grab"])
        run_grab(["migrate", "--db-config", upg_cfg, "--allow-db", "main:migrate", "migrations/008_power_forms.grab"])
        conn = sqlite3.connect(upg_db)
        tbls = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
        expected_v8 = {"cms_forms", "cms_form_fields", "cms_form_submissions"}
        assert expected_v8.issubset(tbls), f"Missing v8 tables: {expected_v8 - tbls}"
        with open(os.path.join(ROOT, "migrations", "008_power_forms.down.sql"), "r", encoding="utf-8") as df:
            conn.executescript(df.read())
        tbls_after = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
        assert not (expected_v8 & tbls_after), "v8 tables were not cleanly rolled back by 008 .down.sql"
        conn.close()

        # Fresh 008 live server DB with dedicated power_db pool alias
        db_path = os.path.join(tmp_dir, "v180.db")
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
        run_grab(["migrate", "--db-config", db_cfg, "--allow-db", "main:migrate", "migrations/008_power_forms.grab"])
        run_grab(["run", "--db-config", db_cfg, "--allow-db", "main:read-write", "--allow-read", ".", "migrations/seed.grab"])

        capture = WebhookCapture()
        wh_srv, wh_port = start_webhook_server(capture)

        uploads_dir = os.path.join(tmp_dir, "uploads")
        os.makedirs(uploads_dir, exist_ok=True)
        env = os.environ.copy()
        env["GRABLAB_UPLOAD_DIR"] = uploads_dir
        env["GRABLAB_MASTER_KEY"] = "0123456789abcdef0123456789abcdef"
        env["GRABLAB_ALLOW_LOOPBACK_WEBHOOKS"] = "1"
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
                "GRABLAB_UPLOAD_DIR,GRABLAB_MASTER_KEY,GRABLAB_ALLOW_LOOPBACK_WEBHOOKS",
                "--allow-net",
                f"127.0.0.1:{wh_port}",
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

        print("[2/5] Testing power_db isolation, RBAC, CSRF, and MCP Bearer rejection...")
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

        st, _, _, raw, lst = editor.req("GET", "/api/admin/forms")
        assert st == 200 and lst["power_db_dedicated"] is True and lst["power_db_alias"] == "power", raw
        st, _, _, html_forms, _ = editor.req("GET", "/admin/forms")
        assert st == 200 and 'data-admin-page="forms"' in html_forms and "<div" not in html_forms.lower()

        # Author, Viewer, unauth, CSRF, MCP Bearer blocks
        assert author.req("GET", "/api/admin/forms")[0] == 403
        assert viewer.req("GET", "/api/admin/forms")[0] == 403
        assert http_req(port, "GET", "/api/admin/forms")[0] == 401
        assert http_req(port, "GET", "/api/admin/forms", headers={"Authorization": "Bearer mcp_tok"})[0] == 401
        assert admin.req("POST", "/api/admin/forms", {"title": "X", "slug": "x1"}, omit_csrf=True)[0] == 403

        print("[3/5] Creating form, fields, GRAB-E402 SSRF checks, and semantic <form>/<fieldset> page...")
        for bad_wh in ["http://example.com/hook", "https://169.254.169.254/latest", "https://10.0.0.1/hook"]:
            st, _, _, raw, _ = admin.req(
                "POST",
                "/api/admin/forms",
                {"title": "Bad", "slug": "bad-form", "webhook_url": bad_wh, "webhook_enabled": True},
            )
            assert st == 422, f"Expected GRAB-E402 422 for {bad_wh}, got {st} {raw}"

        wh_secret = "whsec_grablab_test_5a"
        wh_url = f"http://127.0.0.1:{wh_port}/hook"
        st, _, _, raw, created = editor.req(
            "POST",
            "/api/admin/forms",
            {
                "title": "Sales Inquiry",
                "slug": "sales-inquiry",
                "description": "Contact our team.",
                "status": "published",
                "rate_limit_per_min": "5",
                "min_submit_ms": "0",
                "webhook_url": wh_url,
                "webhook_secret": wh_secret,
                "webhook_enabled": True,
            },
        )
        assert st == 201, f"Create form failed: {st} {raw}"
        fid = created["form"]["id"]
        assert created["form"]["has_webhook_secret"] is True and "webhook_secret_enc" not in created["form"]

        st, _, _, raw, saved = editor.req(
            "PUT",
            f"/api/admin/forms/{fid}/fields",
            {
                "fields": [
                    {"field_key": "full_name", "field_type": "text", "label": "Full Name", "is_required": True, "width_cols": 6},
                    {"field_key": "email", "field_type": "email", "label": "Email", "is_required": True, "width_cols": 6},
                    {"field_key": "seats", "field_type": "int64", "label": "Seats", "is_required": True, "width_cols": 6},
                    {"field_key": "plan", "field_type": "select", "label": "Plan", "is_required": True, "options": ["Starter", "Studio"], "width_cols": 6},
                    {"field_key": "consent", "field_type": "checkbox", "label": "Agree", "is_required": True, "width_cols": 12},
                ]
            },
        )
        assert st == 200 and len(saved["form"]["fields"]) == 5, f"Save fields failed: {st} {raw}"

        st, _, _, form_html, _ = http_req(port, "GET", "/forms/sales-inquiry")
        assert st == 200
        assert "<div" not in form_html.lower(), "Public form HTML must contain zero <div>"
        assert "style=" not in form_html.lower(), "Public form HTML must contain zero inline style="
        assert '<form class="cms-public-form"' in form_html and '<fieldset class="cms-form-fieldset">' in form_html

        print("[4/5] Testing int64 validation, 3x automatic webhook retries, signature, and manual replay...")
        # Invalid int64 float rejected 422
        st, _, _, raw, _ = http_req(
            port,
            "POST",
            "/api/forms/sales-inquiry/submit",
            {"full_name": "Ada", "email": "ada@example.com", "seats": "12.5", "plan": "Studio", "consent": True},
        )
        assert st == 422, f"Expected 422 for float in int64 field, got {st} {raw}"

        # Valid submission -> triggers 3 attempts (2x 503 + 1x 200)
        st, _, _, raw, sub_res = http_req(
            port,
            "POST",
            "/api/forms/sales-inquiry/submit",
            {"full_name": "=CMD('calc')", "email": "ada@example.com", "seats": "25", "plan": "Studio", "consent": True},
        )
        assert st == 201 and sub_res["webhook_status"] == "delivered" and sub_res["webhook_attempts"] == 3, raw
        sub_id = sub_res["submission_id"]

        with capture.lock:
            assert len(capture.requests) == 3, f"Expected 3 webhook attempts, got {len(capture.requests)}"
            last_req = capture.requests[-1]
        ts_hdr = last_req["headers"]["x-grablab-timestamp"]
        sig_hdr = last_req["headers"]["x-grablab-signature"]
        expected_sig = "sha256=" + hashlib.sha256(f"{wh_secret}.{ts_hdr}.{last_req['body']}".encode("utf-8")).hexdigest()
        assert sig_hdr == expected_sig, f"Webhook signature mismatch: {sig_hdr} != {expected_sig}"

        # Manual Replay Webhook -> attempt #4
        st, _, _, raw, rep_res = editor.req("POST", f"/api/admin/forms/{fid}/submissions/{sub_id}/replay-webhook", {})
        assert st == 200 and rep_res["submission"]["webhook_attempts"] == 4 and rep_res["webhook_result"]["status"] == "delivered", raw

        print("[5/5] Testing honeypot spam, dwell-time spam, rate limit 429, and formula-safe CSV export...")
        # Honeypot spam -> quarantined as spam, 0 webhook calls
        before_cnt = len(capture.requests)
        st, _, _, raw, hp_res = http_req(
            port,
            "POST",
            "/api/forms/sales-inquiry/submit",
            {"full_name": "Bot", "email": "bot@example.com", "seats": "1", "plan": "Starter", "consent": True, "company_website": "http://spam.test"},
        )
        assert st == 201 and hp_res["spam_flagged"] is True and hp_res["status"] == "spam", raw
        assert len(capture.requests) == before_cnt, "Spam submission must not fire webhook"

        # CSV export formula neutralization
        st, r_hdrs, _, csv_raw, _ = editor.req("GET", f"/api/admin/forms/{fid}/submissions.csv")
        assert st == 200 and "text/csv" in r_hdrs.get("content-type", "")
        assert "'=CMD('calc')" in csv_raw, f"Expected formula prefix neutralization in CSV:\n{csv_raw}"

        # Dwell-time spam check + 429 rate limit on a fast-dwell form
        st, _, _, raw, f2 = admin.req(
            "POST",
            "/api/admin/forms",
            {"title": "Dwell Guard", "slug": "dwell-guard", "status": "published", "rate_limit_per_min": "3", "min_submit_ms": "5000"},
        )
        assert st == 201, raw
        st, _, _, dw_html, _ = http_req(port, "GET", "/forms/dwell-guard")
        assert st == 200
        gl_ts = extract_hidden_input(dw_html, "_gl_ts")
        gl_sig = extract_hidden_input(dw_html, "_gl_sig")
        st, _, _, raw, dw_res = http_req(
            port,
            "POST",
            "/api/forms/dwell-guard/submit",
            {"_gl_ts": gl_ts, "_gl_sig": gl_sig},
        )
        assert st == 201 and dw_res["spam_flagged"] is True, f"Expected dwell-time spam flag: {raw}"

        # Remaining rate-limit quota (limit=3; 1 used -> 2 more allowed, 4th -> 429)
        http_req(port, "POST", "/api/forms/dwell-guard/submit", {"_gl_ts": gl_ts, "_gl_sig": gl_sig})
        http_req(port, "POST", "/api/forms/dwell-guard/submit", {"_gl_ts": gl_ts, "_gl_sig": gl_sig})
        st429, _, _, raw429, _ = http_req(port, "POST", "/api/forms/dwell-guard/submit", {"_gl_ts": gl_ts, "_gl_sig": gl_sig})
        assert st429 == 429, f"Expected 429 rate limit on 4th submit, got {st429} {raw429}"

        print("ALL Milestone 5A (v1.8.0) release_v180_test.py checks PASSED 100%!")
    finally:
        if wh_srv is not None:
            wh_srv.shutdown()
            wh_srv.server_close()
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
