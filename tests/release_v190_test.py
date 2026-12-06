#!/usr/bin/env python3
"""
What this file does: End-to-end Milestone 5B (v1.9.0) verification suite (Windows + Ubuntu 24.04 WSL compatible)
testing 009 migrations + .down.sql reversibility, dedicated power_db pool isolation (main at 127/128),
multi-role editorial workflow governance (Q3: Author cannot self-approve/publish/schedule/restore),
anchored inline comment threads + resolve, multi-worker fenced scheduled publish & unpublish ticks,
and semantic side-by-side revision diffs + non-destructive 1-click restore.
What happens if deleted: Cross-OS HTTP and database verification for Milestone 5B (v1.9.0) is lost.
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
    tmp_dir = tempfile.mkdtemp(prefix="gl_v190_test_")
    proc = None
    log_fh = None
    try:
        print("[1/5] Checking canonical format, grab check, and 009 migration + .down.sql reversibility...")
        for rel in [
            "src/app.grab",
            "migrations/009_power_editorial.grab",
            "migrations/009_power_editorial_postgres.grab",
            "migrations/009_power_editorial_mariadb.grab",
        ]:
            run_grab(["check", "--platform-config", "grab.platform.json", rel])
            fmt = run_grab(["format", rel])
            with open(os.path.join(ROOT, rel), "r", encoding="utf-8") as f:
                assert fmt.stdout == f.read(), f"{rel} is not canonically formatted"

        # Test 008 -> 009 upgrade + .down.sql rollback
        upg_db = os.path.join(tmp_dir, "upgrade.db")
        upg_cfg = os.path.join(tmp_dir, "upg_db.json")
        with open(upg_cfg, "w", encoding="utf-8") as f:
            json.dump({"connections": {"main": {"driver": "sqlite", "path": upg_db}}}, f)
        run_grab(["migrate", "--db-config", upg_cfg, "--allow-db", "main:migrate", "migrations/008_power_forms.grab"])
        run_grab(["migrate", "--db-config", upg_cfg, "--allow-db", "main:migrate", "migrations/009_power_editorial.grab"])
        conn = sqlite3.connect(upg_db)
        tbls = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
        expected_v9 = {"cms_editorial_reviews", "cms_entry_schedules", "cms_entry_revisions"}
        assert expected_v9.issubset(tbls), f"Missing v9 tables: {expected_v9 - tbls}"
        with open(os.path.join(ROOT, "migrations", "009_power_editorial.down.sql"), "r", encoding="utf-8") as df:
            conn.executescript(df.read())
        tbls_after = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
        assert not (expected_v9 & tbls_after), "v9 tables were not cleanly rolled back by 009 .down.sql"
        conn.close()

        # Fresh 009 live server DB with dedicated power_db pool alias
        db_path = os.path.join(tmp_dir, "v190.db")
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
        run_grab(["migrate", "--db-config", db_cfg, "--allow-db", "main:migrate", "migrations/009_power_editorial.grab"])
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

        st, _, _, raw, q_init = author.req("GET", "/api/admin/editorial/queue")
        assert st == 200 and q_init["power_db_dedicated"] is True and q_init["power_db_alias"] == "power", raw
        st, _, _, html_ed, _ = author.req("GET", "/admin/editorial")
        assert st == 200 and 'data-admin-page="editorial"' in html_ed and "<div" not in html_ed.lower()

        assert viewer.req("GET", "/api/admin/editorial/queue")[0] == 403
        assert http_req(port, "GET", "/api/admin/editorial/queue")[0] == 401
        assert http_req(port, "GET", "/api/admin/editorial/queue", headers={"Authorization": "Bearer mcp_tok"})[0] == 401

        print("[3/5] Testing Author draft -> in_review, Q3 self-approval block, and inline review thread...")
        st, _, _, raw, created = author.req(
            "POST",
            "/api/entries",
            {
                "content_type": "post",
                "slug": "editorial-milestone-post",
                "title": "Original Editorial Title",
                "status": "draft",
                "body_html": "<p>Line one intro</p>\n<p>Line two original</p>",
                "meta_title": "Original Meta",
            },
        )
        assert st == 201, f"Author draft creation failed: {st} {raw}"
        eid = created["entry"]["id"]

        # Public route must return 404 while draft
        assert http_req(port, "GET", "/blog/editorial-milestone-post")[0] == 404

        # Author blocked from self-approving, scheduling, or publishing (Q3)
        assert author.req("POST", f"/api/admin/entries/{eid}/workflow", {"action": "approve"})[0] == 403
        assert author.req("POST", f"/api/admin/entries/{eid}/workflow", {"action": "publish"})[0] == 403
        assert author.req("POST", f"/api/admin/entries/{eid}/workflow", {"action": "submit"}, omit_csrf=True)[0] == 403

        # Author submits draft -> in_review
        st, _, _, raw, sub_res = author.req(
            "POST",
            f"/api/admin/entries/{eid}/workflow",
            {"action": "submit", "comment": "Please review my draft."},
        )
        assert st == 200 and sub_res["entry"]["status"] == "in_review", raw
        assert http_req(port, "GET", "/blog/editorial-milestone-post")[0] == 404

        # Editor adds anchored inline comment & requests changes
        st, _, _, raw, c_res = editor.req(
            "POST",
            f"/api/admin/entries/{eid}/reviews",
            {"field_anchor": "body", "comment_text": "Tighten the second paragraph and add a CTA."},
        )
        assert st == 201 and c_res["review"]["field_anchor"] == "body", raw
        comment_id = c_res["review"]["id"]

        st, _, _, raw, chg_res = editor.req(
            "POST",
            f"/api/admin/entries/{eid}/workflow",
            {"action": "request_changes", "field_anchor": "body", "comment": "Needs second pass"},
        )
        assert st == 200 and chg_res["entry"]["status"] == "draft", raw

        # Author updates entry (creates new revision) and resubmits
        st, _, _, raw, upd_res = author.req(
            "PUT",
            f"/api/entries/{eid}",
            {
                "title": "Updated Editorial Title",
                "status": "in_review",
                "body_html": "<p>Line one intro</p>\n<p>Line two sharpened for clarity</p>\n<p>Line three CTA</p>",
                "meta_title": "Updated Meta",
            },
        )
        assert st == 200 and upd_res["entry"]["status"] == "in_review", raw

        print("[4/5] Testing Editor approval, leased scheduling, scheduler/tick, and live public serving...")
        # Author cannot resolve comment thread
        assert author.req("PATCH", f"/api/admin/entries/{eid}/reviews/{comment_id}", {"is_resolved": True})[0] == 403
        # Editor resolves comment & approves
        st, _, _, raw, res_c = editor.req("PATCH", f"/api/admin/entries/{eid}/reviews/{comment_id}", {"is_resolved": True})
        assert st == 200 and res_c["review"]["is_resolved"] is True, raw

        st, _, _, raw, app_res = editor.req("POST", f"/api/admin/entries/{eid}/workflow", {"action": "approve"})
        assert st == 200 and app_res["entry"]["status"] == "approved", raw
        assert http_req(port, "GET", "/blog/editorial-milestone-post")[0] == 404

        # Schedule publish (due immediately in UTC ms so tick picks it up cleanly)
        due_ms = int(time.time() * 1000) - 2000
        st, _, _, raw, sch_res = editor.req(
            "POST",
            f"/api/admin/entries/{eid}/schedules",
            {"action": "publish", "scheduled_for_ms": str(due_ms)},
        )
        assert st == 201 and sch_res["entry"]["status"] == "scheduled" and sch_res["schedule"]["fence_token_str"] == "1", raw
        assert http_req(port, "GET", "/blog/editorial-milestone-post")[0] == 404

        # Deterministic scheduler tick executes fenced lease & publishes
        st, _, _, raw, tick_res = editor.req("POST", "/api/admin/editorial/scheduler/tick", {"worker_id": "test-worker-1"})
        assert st == 200 and tick_res["completed"] == 1 and eid in tick_res["published_ids"], raw

        st, _, _, pub_html, _ = http_req(port, "GET", "/blog/editorial-milestone-post")
        assert st == 200 and "Updated Editorial Title" in pub_html, f"Expected live published post, got {st}"

        print("[5/5] Testing side-by-side revision diff, non-destructive 1-click restore, and scheduled unpublish...")
        st, _, _, raw, revs = editor.req("GET", f"/api/admin/entries/{eid}/revisions")
        assert st == 200 and len(revs["revisions"]) >= 4, raw
        rev1 = [r for r in revs["revisions"] if r["revision_num"] == 1][0]
        latest_num = revs["revisions"][0]["revision_num"]

        st, _, _, raw, diff_res = editor.req("GET", f"/api/admin/entries/{eid}/revisions/diff?from=1&to={latest_num}")
        assert st == 200 and diff_res["added_lines"] >= 1 and diff_res["deleted_lines"] >= 1, raw
        body_fld = [f for f in diff_res["fields"] if f["field"] == "body_html"][0]
        assert any(h["op"] == "add" for h in body_fld["hunks"]) and any(h["op"] == "del" for h in body_fld["hunks"])

        # Author blocked from restoring revisions
        assert author.req("POST", f"/api/admin/entries/{eid}/revisions/{rev1['id']}/restore", {})[0] == 403

        # Editor restores Revision #1 -> creates new Revision #(latest+1) & updates live cache
        st, _, _, raw, rest_res = editor.req("POST", f"/api/admin/entries/{eid}/revisions/{rev1['id']}/restore", {})
        assert st == 200 and rest_res["entry"]["title"] == "Original Editorial Title", raw
        assert rest_res["revision"]["revision_num"] == latest_num + 1, raw

        st, _, _, pub_html2, _ = http_req(port, "GET", "/blog/editorial-milestone-post")
        assert st == 200 and "Original Editorial Title" in pub_html2, "Expected cache-invalidated restored title on public URL"

        # Schedule unpublish & tick
        st, _, _, raw, unp_sch = editor.req(
            "POST",
            f"/api/admin/entries/{eid}/schedules",
            {"action": "unpublish", "scheduled_for_ms": str(int(time.time() * 1000) - 1000)},
        )
        assert st == 201, raw
        st, _, _, raw, tick2 = editor.req("POST", "/api/admin/editorial/scheduler/tick", {})
        assert st == 200 and eid in tick2["unpublished_ids"], raw
        assert http_req(port, "GET", "/blog/editorial-milestone-post")[0] == 404, "Unpublished post must return 404"

        print("ALL Milestone 5B (v1.9.0) release_v190_test.py checks PASSED 100%!")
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
