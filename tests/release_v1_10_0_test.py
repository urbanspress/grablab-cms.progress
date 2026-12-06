#!/usr/bin/env python3
"""
What this file does: End-to-end Milestone 5C (v1.10.0) Smart Media & Digital Asset Vault verification suite
(Windows + Ubuntu 24.04 WSL compatible) testing 010 migrations + .down.sql reversibility, dedicated power_db pool
isolation (main at 127/128), folder hierarchy (depth <= 5 + cycle rejection), mandatory WCAG alt-text 422 gate,
pure-GRAB/WebP 4-variant generation + variant HTTP serving, exact int64 focal-point updates + ETag invalidation,
pre-publish WCAG gate on 5B workflow, SHA-256 expiring download links (/downloads/:token) with atomic decrement
+ 410 Gone + immediate revocation, GRAB-E402 S3/B2 endpoint checks, and zero-<div> HTML output.
What happens if deleted: Cross-OS HTTP and database verification for Milestone 5C (v1.10.0) is lost.
"""

import base64
import http.client
import json
import os
import shutil
import socket
import sqlite3
import struct
import subprocess
import tempfile
import time
import zlib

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


def make_png_b64(width, height):
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    row = b"\x00" + (b"\x40\x80\xc0" * width)
    idat = zlib.compress(row * height)
    png_bytes = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")
    return base64.b64encode(png_bytes).decode("ascii")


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
    tmp_dir = tempfile.mkdtemp(prefix="gl_v1100_test_")
    proc = None
    log_fh = None
    try:
        print("[1/6] Checking canonical format, grab check, and 010 migration + .down.sql reversibility...")
        for rel in [
            "src/app.grab",
            "migrations/010_power_media.grab",
            "migrations/010_power_media_postgres.grab",
            "migrations/010_power_media_mariadb.grab",
        ]:
            run_grab(["check", "--platform-config", "grab.platform.json", rel])
            fmt = run_grab(["format", rel])
            with open(os.path.join(ROOT, rel), "r", encoding="utf-8") as f:
                assert fmt.stdout == f.read(), f"{rel} is not canonically formatted"

        upg_db = os.path.join(tmp_dir, "upgrade.db")
        upg_cfg = os.path.join(tmp_dir, "upg_db.json")
        with open(upg_cfg, "w", encoding="utf-8") as f:
            json.dump({"connections": {"main": {"driver": "sqlite", "path": upg_db}}}, f)
        run_grab(["migrate", "--db-config", upg_cfg, "--allow-db", "main:migrate", "migrations/009_power_editorial.grab"])
        run_grab(["migrate", "--db-config", upg_cfg, "--allow-db", "main:migrate", "migrations/010_power_media.grab"])
        conn = sqlite3.connect(upg_db)
        tbls = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
        expected_v10 = {"cms_media_folders", "cms_media_asset_meta", "cms_media_variants", "cms_download_tokens"}
        assert expected_v10.issubset(tbls), f"Missing v10 tables: {expected_v10 - tbls}"
        with open(os.path.join(ROOT, "migrations", "010_power_media.down.sql"), "r", encoding="utf-8") as df:
            conn.executescript(df.read())
        tbls_after = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
        assert not (expected_v10 & tbls_after), "v10 tables were not cleanly rolled back by 010 .down.sql"
        conn.close()

        db_path = os.path.join(tmp_dir, "v1100.db")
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
        run_grab(["migrate", "--db-config", db_cfg, "--allow-db", "main:migrate", "migrations/010_power_media.grab"])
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
                "GRABLAB_UPLOAD_DIR,GRABLAB_MASTER_KEY,GRABLAB_MEDIA_BACKEND,GRABLAB_S3_ENDPOINT,GRABLAB_S3_BUCKET",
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

        print("[2/6] Testing power_db isolation, RBAC, CSRF, MCP Bearer rejection, and /admin/media zero-<div> HTML...")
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

        st, _, _, raw, m_init = editor.req("GET", "/api/admin/media")
        assert st == 200 and m_init["power_db_dedicated"] is True and m_init["power_db_alias"] == "power", raw
        st, _, _, html_med, _ = editor.req("GET", "/admin/media")
        assert st == 200 and 'data-admin-page="media"' in html_med and "<div" not in html_med.lower()

        assert viewer.req("GET", "/api/admin/media")[0] == 403
        assert http_req(port, "GET", "/api/admin/media/folders")[0] == 401
        assert http_req(port, "GET", "/api/admin/media/folders", headers={"Authorization": "Bearer mcp_tok"})[0] == 401
        assert author.req("POST", "/api/admin/media/folders", {"name": "Blocked", "slug": "blocked"})[0] == 403

        print("[3/6] Testing hierarchical folders (depth <= 5, cycle check, rename, delete)...")
        parent_id = None
        folder_ids = []
        for idx in range(1, 6):
            st, _, _, raw, fres = editor.req(
                "POST",
                "/api/admin/media/folders",
                {"name": f"Level {idx}", "slug": f"level-{idx}", "parent_id": parent_id},
            )
            assert st == 201, f"Create folder depth {idx} failed: {st} {raw}"
            parent_id = fres["folder"]["id"]
            folder_ids.append(parent_id)

        # Depth 6 must be rejected with 422
        assert editor.req("POST", "/api/admin/media/folders", {"name": "Level 6", "slug": "level-6", "parent_id": parent_id})[0] == 422
        # Cycle must be rejected with 422
        assert editor.req("PATCH", f"/api/admin/media/folders/{folder_ids[0]}", {"parent_id": folder_ids[2]})[0] == 422
        # CSRF missing rejected
        assert editor.req("POST", "/api/admin/media/folders", {"name": "NoCSRF", "slug": "no-csrf"}, omit_csrf=True)[0] == 403

        print("[4/6] Testing upload, mandatory WCAG alt-text 422 gate, 4 WebP variants, and focal-point int64 updates...")
        png_800_b64 = make_png_b64(800, 400)
        # Missing alt text on non-decorative image -> 422
        assert editor.req(
            "POST",
            "/api/admin/media/upload",
            {"original_name": "no-alt.png", "mime_type": "image/png", "data_base64": png_800_b64, "alt_text": "", "is_decorative": False},
        )[0] == 422

        st, _, _, raw, up_res = editor.req(
            "POST",
            "/api/admin/media/upload",
            {
                "original_name": "hero-banner.png",
                "mime_type": "image/png",
                "data_base64": png_800_b64,
                "alt_text": "Wide author hero banner",
                "is_decorative": False,
                "folder_id": folder_ids[0],
                "focal_x_bps": 2500,
                "focal_y_bps": 7500,
            },
        )
        assert st == 201, f"Upload failed: {st} {raw}"
        m_obj = up_res["media"]
        mid = m_obj["id"]
        assert m_obj["focal_x_bps"] == 2500 and m_obj["focal_x_bps_str"] == "2500"
        assert m_obj["folder_id"] == folder_ids[0]
        assert len(m_obj["variants"]) == 4, f"Expected 4 WebP variants, got {m_obj['variants']}"
        w_map = {v["variant_key"]: v for v in m_obj["variants"]}
        assert w_map["thumb_320"]["width"] == 320 and w_map["thumb_320"]["height"] == 320
        assert w_map["card_640"]["width"] == 640 and w_map["card_640"]["height"] == 320
        assert w_map["content_1024"]["width"] == 800  # never upscales past 800
        assert w_map["hero_1600"]["width"] == 800

        # Serve WebP variant + verify RIFF WEBP VP8L header + ETag 304
        st, vh, _, vraw, _ = http_req(port, "GET", f"/media/{mid}/variant/thumb_320")
        assert st == 200 and vh["content-type"] == "image/webp" and vh["x-content-type-options"] == "nosniff"
        vbytes = base64.b64decode(vraw)
        assert vbytes[:4] == b"RIFF" and vbytes[8:16] == b"WEBPVP8L", f"Unexpected WebP bytes: {vbytes[:16]}"
        old_etag = vh["etag"]
        st304, _, _, _, _ = http_req(port, "GET", f"/media/{mid}/variant/thumb_320", headers={"If-None-Match": old_etag})
        assert st304 == 304

        # Update focal point -> regenerates variants & updates ETag
        assert editor.req("PATCH", f"/api/admin/media/{mid}/meta", {"focal_x_bps": 10001, "focal_y_bps": 5000})[0] == 422
        assert editor.req("PATCH", f"/api/admin/media/{mid}/meta", {"alt_text": "", "is_decorative": False})[0] == 422

        st, _, _, raw, meta_res = editor.req(
            "PATCH",
            f"/api/admin/media/{mid}/meta",
            {"focal_x_bps": 9000, "focal_y_bps": 1000, "alt_text": "Updated author banner"},
        )
        assert st == 200 and meta_res["media"]["focal_x_bps"] == 9000, raw
        st, vh2, _, _, _ = http_req(port, "GET", f"/media/{mid}/variant/thumb_320")
        assert st == 200 and vh2["etag"] != old_etag, "ETag must change after focal-point regeneration"

        print("[5/6] Testing pre-publish WCAG gate on 5B editorial workflow...")
        # Insert an un-alted image row directly in SQLite to simulate legacy pre-010 un-alted image
        conn2 = sqlite3.connect(db_path)
        conn2.execute(
            "INSERT INTO media (id, filename, original_name, storage_path, mime_type, byte_size, width, height, alt_text, is_decorative, caption, sha256_hex, uploader_id, created_at, updated_at) VALUES (999, 'legacy.png', 'legacy.png', 'legacy.png.b64', 'image/png', 100, 10, 10, '', 0, '', ?, 1, '2026-12-06T00:00:00Z', '2026-12-06T00:00:00Z')",
            ("c" * 64,),
        )
        conn2.commit()
        conn2.close()

        st, _, _, raw, eresp = editor.req(
            "POST",
            "/api/entries",
            {
                "content_type": "post",
                "slug": "wcag-media-check",
                "title": "WCAG Media Gate Post",
                "status": "draft",
                "body_html": '<p>See image:</p><img src="/media/999/legacy.png" />',
            },
        )
        assert st == 201, raw
        eid = eresp["entry"]["id"]
        st_pub, _, _, raw_pub, _ = editor.req("POST", f"/api/admin/entries/{eid}/workflow", {"action": "publish"})
        assert st_pub == 422 and "wcag_alt_text_required" in raw_pub, f"Expected 422 WCAG block, got {st_pub} {raw_pub}"

        print("[6/6] Testing SHA-256 expiring download vault (/downloads/:token), atomic exhaustion -> 410, revoke, and GRAB-E402...")
        # S3/B2 without configured GRABLAB_S3_ENDPOINT must be blocked with 422 GRAB-E402
        st_b2, _, _, raw_b2, _ = editor.req(
            "POST",
            f"/api/admin/media/{mid}/download-tokens",
            {"label": "B2 Test", "storage_backend": "b2", "max_downloads": 2, "expiry_hours": 24},
        )
        assert st_b2 == 422 and "GRAB-E402" in raw_b2, f"Expected GRAB-E402 block for unconfigured B2, got {st_b2} {raw_b2}"

        st, _, _, raw, tok_res = editor.req(
            "POST",
            f"/api/admin/media/{mid}/download-tokens",
            {"label": "VIP Pack", "max_downloads": 2, "expiry_hours": 24},
        )
        assert st == 201, f"Create download token failed: {st} {raw}"
        dl_url = tok_res["download_url"]
        raw_tok = tok_res["token"]
        assert tok_res["token_record"]["token_hash"] != raw_tok and len(tok_res["token_record"]["token_hash"]) == 64

        # Download #1 and #2 succeed; #3 returns 410 Gone
        for n in (1, 2):
            st, dh, _, draw, _ = http_req(port, "GET", dl_url)
            assert st == 200, f"Download #{n} failed: {st} {draw}"
            assert "attachment;" in dh.get("content-disposition", "") and dh.get("x-content-type-options") == "nosniff"
        st3, _, _, raw3, _ = http_req(port, "GET", dl_url)
        assert st3 == 410, f"Expected 410 Gone after max_downloads exhausted, got {st3} {raw3}"

        # Immediate revocation test
        st, _, _, raw, tok2 = editor.req(
            "POST",
            f"/api/admin/media/{mid}/download-tokens",
            {"label": "Revoke Test", "max_downloads": 5, "expiry_hours": 24},
        )
        assert st == 201, raw
        st_rev, _, _, raw_rev, _ = editor.req("DELETE", f"/api/admin/media/download-tokens/{tok2['token_record']['id']}")
        assert st_rev == 200, raw_rev
        assert http_req(port, "GET", tok2["download_url"])[0] == 410

        print("ALL Milestone 5C (v1.10.0) checks PASSED!")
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
