#!/usr/bin/env python3
"""
What this file does: End-to-end Milestone 4B integration test suite (Windows + Ubuntu 24.04 WSL compatible)
verifying 007 migrations + .down.sql reversibility, /admin/messages + #cms-notif-btn feed, 6-pillar 0-100
Grex AI health scorecards, Blast-Radius Preview & Fix with atomic SHA-256 apply + replay protection +
1-click rollback, and grex_site_memory secret/PII redaction and CRUD.
What happens if deleted: Cross-OS HTTP and database verification for Milestone 4B (v1.7.0) in GrabLab CMS is lost.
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
    tmp_dir = tempfile.mkdtemp(prefix="gl_v170_test_")
    proc = None
    log_fh = None
    try:
        print("[1/5] Checking canonical format, grab check & 007 migration + .down.sql reversibility...")
        for rel in [
            "src/app.grab",
            "migrations/007_nextgen_health_memory.grab",
            "migrations/007_nextgen_health_memory_postgres.grab",
            "migrations/007_nextgen_health_memory_mariadb.grab",
        ]:
            run_grab(["check", "--platform-config", "grab.platform.json", rel])
            fmt = run_grab(["format", rel])
            with open(os.path.join(ROOT, rel), "r", encoding="utf-8") as f:
                assert fmt.stdout == f.read(), f"{rel} is not canonically formatted"

        # Test 006 -> 007 upgrade + .down.sql rollback + fresh 007
        upg_db = os.path.join(tmp_dir, "upgrade.db")
        upg_cfg = os.path.join(tmp_dir, "upg_db.json")
        with open(upg_cfg, "w", encoding="utf-8") as f:
            json.dump({"connections": {"main": {"driver": "sqlite", "path": upg_db}}}, f)
        run_grab(["migrate", "--db-config", upg_cfg, "--allow-db", "main:migrate", "migrations/006_nextgen_components.grab"])
        run_grab(["migrate", "--db-config", upg_cfg, "--allow-db", "main:migrate", "migrations/007_nextgen_health_memory.grab"])
        conn = sqlite3.connect(upg_db)
        tbls = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
        expected_v7 = {
            "grex_audit_runs",
            "site_health_findings",
            "admin_notifications",
            "grex_site_memory",
            "grex_fix_snapshots",
        }
        assert expected_v7.issubset(tbls), f"Missing v7 tables: {expected_v7 - tbls}"
        with open(os.path.join(ROOT, "migrations", "007_nextgen_health_memory.down.sql"), "r", encoding="utf-8") as df:
            conn.executescript(df.read())
        tbls_after = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
        assert not (expected_v7 & tbls_after), "v7 tables were not cleanly rolled back by .down.sql"
        conn.close()

        # Fresh 007 live server DB
        db_path = os.path.join(tmp_dir, "v170.db")
        db_cfg = os.path.join(tmp_dir, "db.json")
        with open(db_cfg, "w", encoding="utf-8") as f:
            json.dump({"connections": {"main": {"driver": "sqlite", "path": db_path}}}, f)
        run_grab(["migrate", "--db-config", db_cfg, "--allow-db", "main:migrate", "migrations/007_nextgen_health_memory.grab"])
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

        print("[2/5] Testing RBAC, CSRF, MCP Bearer rejection, and /admin/messages HTML route...")
        admin = Client(port)
        admin.login("admin@example.com", "AdminPass12345!", setup=True, name="Admin Owner")
        st, _, _, raw, _ = admin.req(
            "POST",
            "/api/admin/users",
            {"email": "viewer@example.com", "display_name": "Viewer User", "role": "viewer", "password": "ViewerPass12345!"},
        )
        assert st == 201, f"Create viewer failed: {st} {raw}"
        viewer = Client(port)
        viewer.login("viewer@example.com", "ViewerPass12345!")

        # /admin/messages HTML route (admin 200, viewer 403)
        st, _, _, msg_html, _ = admin.req("GET", "/admin/messages")
        assert st == 200 and 'data-admin-page="messages"' in msg_html and "<div" not in msg_html.lower()
        st, _, _, _, _ = viewer.req("GET", "/admin/messages")
        assert st == 403

        # Unauthenticated, viewer, CSRF, and MCP bearer rejections
        st, _, _, _, _ = http_req(port, "GET", "/api/admin/notifications")
        assert st == 401
        st, _, _, _, _ = viewer.req("GET", "/api/admin/notifications")
        assert st == 403
        st, _, _, _, _ = admin.req("POST", "/api/grex/audits/run", {}, omit_csrf=True)
        assert st == 403
        st, _, _, _, _ = http_req(
            port,
            "GET",
            "/api/admin/notifications",
            headers={"Authorization": "Bearer mcp_fake_token"},
        )
        assert st == 401

        print("[3/5] Running 6-pillar 0-100 audit scorecard & verifying #cms-notif-btn notifications feed...")
        # Create a published post missing meta_description so audit flags it as fixable
        st, _, _, raw, _ = admin.req(
            "POST",
            "/api/entries",
            {
                "content_type": "post",
                "slug": "health-audit-sample",
                "title": "Health Audit Sample",
                "status": "published",
                "body_html": "<p>Clean semantic copy.</p>",
            },
        )
        assert st == 201, f"Create entry failed: {st} {raw}"

        st, _, _, raw, run1 = admin.req("POST", "/api/grex/audits/run", {"trigger_kind": "scheduled"})
        assert st == 201, f"Run audit failed: {st} {raw}"
        audit1 = run1["audit"]
        assert 0 <= audit1["total_score"] < 100
        assert audit1["total_score_str"] == str(audit1["total_score"])
        assert len(audit1["pillar_scores"]) == 6
        fixables = [f for f in audit1["findings"] if f.get("fixable")]
        assert len(fixables) >= 2, f"Expected >=2 fixable findings, got {audit1['findings']}"

        st, _, _, raw, notifs = admin.req("GET", "/api/admin/notifications")
        assert st == 200 and notifs["unread_count"] >= 1, f"Expected unread notification: {raw}"
        nid = notifs["notifications"][0]["id"]
        st, _, _, _, read_res = admin.req("POST", f"/api/admin/notifications/{nid}/read", {})
        assert st == 200 and read_res["notification"]["is_read"] is True
        st, _, _, _, notifs2 = admin.req("GET", "/api/admin/notifications")
        assert st == 200 and notifs2["unread_count"] == 0

        print("[4/5] Testing One-Click Preview & Fix, SHA-256 apply, replay protection, and 1-Click Rollback...")
        target_finding = fixables[0]
        fid = target_finding["finding_id"]
        st, _, _, raw, prev_res = admin.req("POST", f"/api/grex/audits/findings/{fid}/preview-fix", {})
        assert st == 200, f"Preview & Fix failed: {st} {raw}"
        assert prev_res["sandbox_dry_run"]["passed"] is True
        assert prev_res["projected_total_score"] > prev_res["current_total_score"]
        assert len(prev_res["blast_radius_report"]["affected_tables"]) >= 1
        assert len(prev_res["regression_warnings"]) >= 1

        # Tampered digest or wrong token -> 403
        st, _, _, _, _ = admin.req(
            "POST",
            f"/api/grex/audits/findings/{fid}/apply-fix",
            {
                "snapshot_id": prev_res["snapshot_id"],
                "approval_token": prev_res["approval_token"],
                "payload_sha256": "0" * 64,
            },
        )
        assert st == 403

        # Apply atomically -> score improves (+delta)
        st, _, _, raw, app_res = admin.req(
            "POST",
            f"/api/grex/audits/findings/{fid}/apply-fix",
            {
                "snapshot_id": prev_res["snapshot_id"],
                "approval_token": prev_res["approval_token"],
                "payload_sha256": prev_res["payload_sha256"],
            },
        )
        assert st == 200, f"Apply fix failed: {st} {raw}"
        assert app_res["audit"]["total_score"] > audit1["total_score"]
        assert app_res["audit"]["delta_score"] > 0
        assert app_res["audit"]["delta_score_str"].startswith("+")

        # Replay of single-use approval token -> 409
        st, _, _, _, _ = admin.req(
            "POST",
            f"/api/grex/audits/findings/{fid}/apply-fix",
            {
                "snapshot_id": prev_res["snapshot_id"],
                "approval_token": prev_res["approval_token"],
                "payload_sha256": prev_res["payload_sha256"],
            },
        )
        assert st == 409

        # 1-Click Rollback -> restores exact pre-mutation state and score drops back (-delta)
        snap_id = prev_res["snapshot_id"]
        st, _, _, raw, rb_res = admin.req("POST", f"/api/grex/snapshots/{snap_id}/restore", {})
        assert st == 200, f"Rollback failed: {st} {raw}"
        assert rb_res["restored"] is True
        assert rb_res["audit"]["total_score"] == audit1["total_score"]
        assert rb_res["audit"]["delta_score"] < 0
        assert rb_res["audit"]["delta_score_str"].startswith("-")

        # Replay restore -> 409
        st, _, _, _, _ = admin.req("POST", f"/api/grex/snapshots/{snap_id}/restore", {})
        assert st == 409

        print("[5/5] Testing grex_site_memory Brand Brain CRUD, secret/PII redaction, and float 422 rejection...")
        st, _, _, raw, sync_res = admin.req("POST", "/api/grex/memory/sync", {})
        assert st == 200 and sync_res["synced_count"] >= 2, f"Sync failed: {st} {raw}"

        # Reject secrets/PII and float confidence
        st, _, _, _, sec_res = admin.req(
            "POST",
            "/api/grex/memory",
            {
                "category": "brand_voice",
                "memory_key": "bad_secret",
                "summary_text": "Use api_key=sk-1234567890abcdef1234567890 in headers",
                "confidence_bps": "9500",
            },
        )
        assert st == 422 and sec_res["error"] == "MEMORY_SECRET_REJECTED"

        st, _, _, _, flt_res = admin.req(
            "POST",
            "/api/grex/memory",
            {
                "category": "brand_voice",
                "memory_key": "bad_float",
                "summary_text": "Keep plain English headings.",
                "confidence_bps": "95.5",
            },
        )
        assert st == 422 and flt_res["error"] == "INVALID_CONFIDENCE_BPS"

        # Create, pin/unpin, edit, and prune memory rule
        st, _, _, raw, mem_res = admin.req(
            "POST",
            "/api/grex/memory",
            {
                "category": "forbidden_terms",
                "memory_key": "no_buzzwords",
                "summary_text": "Avoid hollow hype buzzwords in product descriptions.",
                "confidence_bps": "9800",
                "is_pinned": True,
            },
        )
        assert st == 201, f"Create memory failed: {st} {raw}"
        mem_id = mem_res["memory"]["memory_id"]
        assert mem_res["memory"]["confidence_bps_str"] == "9800"
        assert mem_res["memory"]["is_pinned"] is True

        st, _, _, _, pin_res = admin.req("POST", f"/api/grex/memory/{mem_id}/pin", {"is_pinned": False})
        assert st == 200 and pin_res["memory"]["is_pinned"] is False

        st, _, _, _, upd_res = admin.req("PATCH", f"/api/grex/memory/{mem_id}", {"summary_text": "Avoid hollow buzzwords across all landing pages.", "is_pinned": True})
        assert st == 200 and upd_res["memory"]["is_pinned"] is True

        st, _, _, _, del_res = admin.req("DELETE", f"/api/grex/memory/{mem_id}")
        assert st == 200 and del_res["deleted"] is True

        print("ALL GRABLAB CMS v1.7.0 MILESTONE 4B INTEGRATION TESTS PASSED (100%)!")
    finally:
        if proc is not None:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except Exception:
                proc.kill()
        if log_fh is not None:
            try:
                log_fh.close()
            except Exception:
                pass
        shutil.rmtree(tmp_dir, ignore_errors=True)


if __name__ == "__main__":
    main()
